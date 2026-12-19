// Flycleard·FCE 飞控子站后端（本地/正式通用）
// 职责：账号体系（注册+邮箱验证+登录+找回密码）+ 真实 SMTP 发信
// 注意：SimpleFSD 是连飞服务器，与网站无关；本服务才是网站自己的后端。
//
// 邮件链接采用单个签名 token（JWT）：点击链接本身不产生任何副作用，
// 进入网页后必须再次确认才会执行（防误触）。
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import crypto from 'node:crypto'
import os from 'node:os'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import nodemailer from 'nodemailer'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'))
const DATA_DIR = path.join(__dirname, 'data')
const USERS_FILE = path.join(DATA_DIR, 'users.json')

/* ---------------- FSD 连飞服务器对接（Go FSD，HTTP 管理接口） ---------------- */
let FSD_HTTP = { base: '', secret: '' }
// 本地开发：FCE·WEB/pilot/server 与 FCE·FSD 平级（FCE-FULL 布局）；
// 旧布局 fsd/pilot/server 与 fsd/fsdserver 平级；生产：/www/flycleard/{pilot-server,fsd}
const FSD_CONFIG_CANDIDATES = [
  '../../FCE·FSD/config.json',
  '../../../FCE·FSD/config.json',
  '../../fsdserver/config.json',
  '../fsd/config.json',
]
// 也可用环境变量 FSD_CONFIG 指定配置路径（优先级最高）
if (process.env.FSD_CONFIG) FSD_CONFIG_CANDIDATES.unshift(process.env.FSD_CONFIG)
for (const p of FSD_CONFIG_CANDIDATES.map((r) => path.resolve(__dirname, r))) {
  try {
    const fsdCfg = JSON.parse(fs.readFileSync(p, 'utf8'))
    FSD_HTTP = { base: `http://127.0.0.1:${String(fsdCfg.httpPort).split(':').pop()}`, secret: fsdCfg.httpSecret }
    break
  } catch { /* 尝试下一个路径 */ }
}

async function fsdApi(pathname, body) {
  if (!FSD_HTTP.base) return null
  try {
    const res = await fetch(`${FSD_HTTP.base}${pathname}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'X-FSD-Secret': FSD_HTTP.secret, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null // FSD 未启动或网络异常
  }
}

/* ---------------- 数据存储（本地测试用 JSON 文件，后续可平滑换数据库） ---------------- */
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true })

function loadUsers() {
  try {
    return JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'))
  } catch {
    return []
  }
}
function saveUsers(users) {
  fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2), 'utf8')
}

/* ---------------- 待验证注册（内存）：确认链接后才会真正创建账号 ---------------- */
// pendingRegisters: { uid: { cid, username, email, passwordHash, expire } }
const pendingRegisters = new Map()
const PENDING_TTL = 15 * 60 * 1000

function putPendingRegister(data) {
  const uid = crypto.randomUUID()
  pendingRegisters.set(uid, { ...data, expire: Date.now() + PENDING_TTL })
  // 顺手清理过期项
  for (const [k, v] of pendingRegisters) {
    if (Date.now() > v.expire) pendingRegisters.delete(k)
  }
  return uid
}

/* ---------------- 邮件链接签名 token（JWT，15 分钟有效） ---------------- */
// payload: { uid?, email, purpose: 'register'|'reset' }
function signLinkToken(payload, expiresIn = '15m') {
  // n = 随机 nonce：重置等一次性动作在确认后记录 nonce，链接不可重复使用
  return jwt.sign({ ...payload, n: crypto.randomBytes(16).toString('hex') }, config.jwtSecret, { expiresIn })
}

// 已消耗的一次性 nonce（确认类动作完成后记录，链接即作废）
const consumedNonces = new Set()

function verifyLinkToken(token, purpose) {
  try {
    const payload = jwt.verify(String(token), config.jwtSecret)
  if (payload.purpose !== purpose) return { ok: false, message: '链接类型不符' }
  if (payload.n && consumedNonces.has(payload.n)) return { ok: false, message: '该链接已被使用，请重新获取' }
  return { ok: true, payload }
  } catch {
    return { ok: false, message: '链接无效或已过期，请重新获取' }
  }
}

/* ---------------- 发信频率限制（内存）：防止接口被刷、借平台向他人邮箱轰炸 ---------------- */
// key: `${purpose}:${目标邮箱}` → 最近一小时的发送时刻列表
const mailLimiter = new Map()
const MAIL_INTERVAL_MS = 60 * 1000 // 同一目标两次发送至少间隔 60 秒
const MAIL_HOURLY = 10             // 同一目标每小时最多 10 封

// 发信前调用：允许则登记本次发送并返回 ok；发送失败时用 refundCode 撤销登记
function issueCode(target, owner, purpose) {
  const key = `${purpose}:${String(target).trim().toLowerCase()}`
  const now = Date.now()
  const times = (mailLimiter.get(key) || []).filter((t) => now - t < 60 * 60 * 1000)
  const last = times[times.length - 1]
  if (last && now - last < MAIL_INTERVAL_MS) {
    const wait = Math.ceil((MAIL_INTERVAL_MS - (now - last)) / 1000)
    return { ok: false, message: `发送过于频繁，请 ${wait} 秒后重试` }
  }
  if (times.length >= MAIL_HOURLY) return { ok: false, message: '该邮箱发送次数过多，请一小时后再试' }
  times.push(now)
  mailLimiter.set(key, times)
  if (mailLimiter.size > 5000) {
    for (const [k, v] of mailLimiter) if (!v.some((t) => now - t < 60 * 60 * 1000)) mailLimiter.delete(k)
  }
  return { ok: true }
}

function refundCode(target, purpose) {
  const key = `${purpose}:${String(target).trim().toLowerCase()}`
  const times = mailLimiter.get(key)
  if (times) times.pop()
}

/* ---------------- SMTP（腾讯企业邮箱） ---------------- */
const transporter = nodemailer.createTransport({
  host: config.smtp.host,
  port: config.smtp.port,
  secure: true,
  auth: { user: config.smtp.user, pass: config.smtp.pass },
})

const mailFrom = `"Flycleard·FCE" <${config.smtp.user}>`

// 邮件统一使用纯文本（全文字）形式
function buildVerifyEmail(cid, link, expired) {
  return `Flycleard·FCE模拟飞行平台

你正在为 CID ${cid} 注册飞控账号。

请点击以下链接完成邮箱验证（二次确认后账号才会创建，${expired}内有效）：
${link}

如果这不是你本人的操作，请忽略本邮件；该链接泄露可能导致账号被他人注册，请勿转发。

—— Flycleard·FCE模拟飞行平台（系统邮件，请勿直接回复）`
}

function buildResetEmail(email, link, expired) {
  return `Flycleard·FCE模拟飞行平台

有人请求重置邮箱 ${email} 对应账号的密码。

请点击以下链接进行二次确认，确认后即可设置新密码，新密码提交后立即生效（${expired}内有效）：
${link}

如果这不是你本人的操作，请忽略本邮件，你的密码不会改变。请勿转发本邮件。

—— Flycleard·FCE模拟飞行平台（系统邮件，请勿直接回复）`
}

/* 邮件正文：纯文本，按「品牌头 / 称呼 / 标题 / 分隔线 / 正文块 / 页脚」排布 */
function mailShell({ name, title, blocks = [], footerNote }) {
  const line = '------------------------------------------------------------'
  const out = []
  out.push('Flycleard')
  out.push('FCE · 模拟飞行的服务平台')
  out.push(line)
  out.push('')
  out.push(`你好，${name}`)
  out.push('')
  out.push(title)
  out.push(line)
  for (const b of blocks) {
    out.push('')
    if (b.label) out.push(b.label)
    if (b.text) {
      for (const ln of String(b.text).split(/\r?\n/)) out.push('    ' + ln)
    }
  }
  out.push('')
  out.push(line)
  if (footerNote) out.push(footerNote)
  out.push('')
  out.push('此邮件由系统自动发送，请不要直接回复此邮件。')
  out.push('如有疑问请联系 schina@flycleard.cn')
  out.push('')
  out.push(`Flycleard · ${new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}`)
  return out.join('\n')
}

/* 通知：纯文本 + HTML 一起发 */
function sendNotification(to, subject, payload) {
  const text = mailShell(payload)
  const html = mailHtml(payload)
  return sendMail(to, subject, text, html)
}

/* HTML 版邮件：白底卡片、深色文字、引用块带左侧竖线 */
function mailHtml({ name, title, blocks = [], footerNote }) {
  const esc = (v) => String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const rows = blocks.map((b) => {
    const label = b.label ? `<div style="font-size:13px;color:#8a8a8a;margin:0 0 6px">${esc(b.label)}</div>` : ''
    const body = b.text
      ? `<div style="font-size:14px;line-height:1.75;color:#1a1a1a;white-space:pre-wrap;background:${b.quote ? '#fafafa' : 'transparent'};border-left:${b.quote ? '3px solid #1a1a1a' : 'none'};padding:${b.quote ? '10px 14px' : '0'}">${esc(b.text)}</div>`
      : ''
    return `<div style="margin:0 0 18px">${label}${body}</div>`
  }).join('')

  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px;background:#f2f2f2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e6e6e6;border-radius:8px">
    <tr><td style="padding:26px 32px 0">
      <div style="font-size:22px;font-weight:800;color:#111;letter-spacing:0.2px">Flycleard</div>
      <div style="font-size:12.5px;color:#8a8a8a;margin-top:4px">FCE · 模拟飞行的服务平台</div>
    </td></tr>
    <tr><td style="padding:18px 32px 0"><div style="height:1px;background:#ececec"></div></td></tr>
    <tr><td style="padding:22px 32px 0">
      <div style="font-size:14px;color:#4a4a4a">你好，${esc(name)}</div>
      <div style="font-size:18px;font-weight:700;color:#111;margin-top:14px">${esc(title)}</div>
    </td></tr>
    <tr><td style="padding:20px 32px 0">${rows}</td></tr>
    <tr><td style="padding:0 32px"><div style="height:1px;background:#ececec"></div></td></tr>
    <tr><td style="padding:16px 32px 0">
      ${footerNote ? `<div style="font-size:13px;color:#4a4a4a;line-height:1.7;margin-bottom:12px">${esc(footerNote)}</div>` : ''}
      <div style="font-size:12px;color:#8a8a8a;line-height:1.8">
        此邮件由系统自动发送，请不要直接回复此邮件。<br>
        如有疑问请联系 <a href="mailto:schina@flycleard.cn" style="color:#1a1a1a">schina@flycleard.cn</a>
      </div>
      <div style="font-size:12px;color:#b0b0b0;margin:14px 0 24px">Flycleard · ${new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}</div>
    </td></tr>
  </table>
</body></html>`
}

function fmtMailTime(ms) {
  return new Date(ms).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
}

async function sendMail(to, subject, text, html) {
  await transporter.sendMail({
    from: mailFrom,
    to,
    subject,
    text,
    ...(html ? { html } : {}),
    replyTo: 'schina@flycleard.cn',
    headers: { 'X-Flycleard-Mail': 'notification' },
  })
}

/* ---------------- 小工具 ---------------- */
function json(res, status, obj) {
  const body = JSON.stringify(obj)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  })
  res.end(body)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = ''
    let over = false
    req.on('data', (c) => {
      if (over) return
      data += c
      if (data.length > 50e6) {
        // 超限：停止累积并释放已收的内容，由请求入口回 413。
        // 这里不能直接断开连接——断开了 413 就发不出去，客户端只会看到“网络错误”而不是“请求体过大”。
        over = true
        data = ''
        const err = new Error('body too large')
        err.code = 'BODY_TOO_LARGE'
        reject(err)
      }
    })
    req.on('end', () => {
      if (over) return
      try {
        resolve(data ? JSON.parse(data) : {})
      } catch {
        resolve(null)
      }
    })
    req.on('error', reject)
  })
}

function isEmail(s) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || ''))
}

function publicUser(u) {
  // 平台 ID = 按注册时间排序的第几位
  const ordered = loadUsers().slice().sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))
  const platformId = ordered.findIndex((x) => x.cid === u.cid) + 1
  return {
    cid: u.cid, platformId, username: u.username, email: u.email, rating: u.rating, permission: u.permission,
    created_at: u.createdAt, solo: !!u.solo, um: !!u.um, programTower: !!u.programTower, tier2: !!u.tier2,
    avatarType: u.avatarType || 'letter', qq: u.qq || 0, updatedAt: u.avatarUpdatedAt || 0,
  }
}

const ok = (message, data = null, extra = {}) => ({ status: 'SUCCESS', message, data, ...extra })

/* ---------------- 路由 ---------------- */
const routes = []

function route(method, path, handler) {
  routes.push({ method, path, handler })
}

// 注册第一步：校验并暂存注册信息，发送确认链接邮件
route('POST', '/api/users/register/request', async (req, res, body) => {
  const { username, email, password, cid } = body || {}
  const uname = String(username ?? '').trim()
  const mail = String(email ?? '').trim().toLowerCase()
  const pwd = String(password ?? '')
  // CID 必须是纯数字（Number() 会把 "1e3"、true 等也当成数字）
  if (!uname || !isEmail(mail) || !pwd || !/^\d{1,9}$/.test(String(cid ?? '').trim()) || Number(cid) <= 0) {
    return json(res, 400, { status: 'ILLEGAL_PARAM', message: '参数不合法' })
  }
  if (uname.length > 20) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '用户名最多 20 个字符' })
  if (mail.length > 120) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '邮箱地址过长' })
  if (pwd.length < 6) {
    return json(res, 400, { status: 'WEAK_PASSWORD', message: '密码至少 6 位' })
  }
  if (Buffer.byteLength(pwd, 'utf8') > 72) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '密码过长（最多 72 字节）' })
  const users = loadUsers()
  if (users.some((u) => u.email.toLowerCase() === mail)) {
    return json(res, 400, { status: 'EMAIL_TAKEN', message: '该邮箱已被注册' })
  }
  if (users.some((u) => u.cid === Number(cid))) {
    return json(res, 400, { status: 'CID_TAKEN', message: '该 CID 已被注册' })
  }
  if (users.some((u) => u.username.toLowerCase() === uname.toLowerCase())) {
    return json(res, 400, { status: 'USERNAME_TAKEN', message: '该用户名已被使用' })
  }

  // 同一邮箱 60 秒内只发一封、每小时最多 10 封
  const issued = issueCode(mail, cid, 'register')
  if (!issued.ok) return json(res, 400, { status: 'EMAIL_SEND_INTERVAL', message: issued.message })

  const passwordHash = bcrypt.hashSync(pwd, 10)
  const uid = putPendingRegister({ cid: Number(cid), username: uname, email: mail, passwordHash })
  const token = signLinkToken({ uid, email: mail, purpose: 'register' })
  const link = `${config.siteUrl}/verify?token=${token}`

  try {
    await sendMail(mail, 'Flycleard·FCE 邮箱验证', buildVerifyEmail(cid, link, '15 分钟'))
  } catch (err) {
    pendingRegisters.delete(uid)
    refundCode(mail, 'register')
    console.error('[SMTP] 发送失败:', err.message)
    return json(res, 502, { status: 'SEND_EMAIL_FAIL', message: '邮件发送失败，请稍后重试' })
  }
  const data = { email: mail }
  if (config.devExposeCode) data.devLink = link
  return json(res, 200, { status: 'SEND_EMAIL_SUCCESS', message: '邮件发送成功', data })
})

// 注册第二步：点击邮件链接后，网页内二次确认 → 正式创建账号
route('POST', '/api/users/register/verify', async (req, res, body) => {
  const { token } = body || {}
  const check = verifyLinkToken(token, 'register')
  if (!check.ok) return json(res, 400, { status: 'LINK_INVALID', message: check.message })

  const pending = pendingRegisters.get(check.payload.uid)
  if (!pending || Date.now() > pending.expire) {
    pendingRegisters.delete(check.payload.uid)
    return json(res, 400, { status: 'LINK_INVALID', message: '链接无效或已过期，请重新获取' })
  }

  const users = loadUsers()
  // 暂存期间可能有人抢注，重新校验唯一性
  if (users.some((u) => u.email.toLowerCase() === pending.email)) {
    pendingRegisters.delete(check.payload.uid)
    return json(res, 400, { status: 'EMAIL_TAKEN', message: '该邮箱已被注册' })
  }
  if (users.some((u) => u.cid === pending.cid)) {
    pendingRegisters.delete(check.payload.uid)
    return json(res, 400, { status: 'CID_TAKEN', message: '该 CID 已被注册' })
  }
  if (users.some((u) => u.username.toLowerCase() === pending.username.toLowerCase())) {
    pendingRegisters.delete(check.payload.uid)
    return json(res, 400, { status: 'USERNAME_TAKEN', message: '该用户名已被使用' })
  }

  users.push({
    cid: pending.cid,
    username: pending.username,
    email: pending.email,
    passwordHash: pending.passwordHash,
    rating: 1,
    permission: 0,
    createdAt: new Date().toISOString(),
  })
  saveUsers(users)
  pendingRegisters.delete(check.payload.uid)
  return json(res, 200, { status: 'REGISTER_SUCCESS', message: '注册成功', data: true })
})

// 账号可用性检测（注册页逐项即时检测）
route('GET', '/api/users/availability', async (req, res) => {
  const q = new URL(req.url, `http://${req.headers.host || 'localhost'}`).searchParams
  const users = loadUsers()
  const result = {}
  const cid = q.get('cid')
  const username = q.get('username')
  const email = q.get('email')
  if (cid !== null) {
    // 与注册接口同一规则：纯数字、正数、1~9 位
    const n = Number(cid)
    result.cid = /^\d{1,9}$/.test(cid.trim()) && n > 0 && !users.some((u) => u.cid === n)
  }
  if (username !== null) {
    result.username = !!username.trim() && !users.some((u) => u.username.toLowerCase() === username.trim().toLowerCase())
  }
  if (email !== null) {
    result.email = isEmail(email) && !users.some((u) => u.email.toLowerCase() === email.toLowerCase())
  }
  // pending：已有同 CID/邮箱的注册正在等待验证，也视为占用
  for (const p of pendingRegisters.values()) {
    if (Date.now() > p.expire) continue
    if (cid !== null && String(p.cid) === cid.trim()) result.cid = false
    if (username !== null && p.username.toLowerCase() === username.trim().toLowerCase()) result.username = false
    if (email !== null && p.email.toLowerCase() === email.trim().toLowerCase()) result.email = false
  }
  return json(res, 200, { status: 'SUCCESS', message: 'ok', data: result })
})

// 登录
route('POST', '/api/users/sessions', async (req, res, body) => {
  const { username, password } = body || {}
  if (!username || !password) {
    return json(res, 400, { status: 'ILLEGAL_PARAM', message: '参数不合法' })
  }
  const key = String(username).toLowerCase()
  const user = loadUsers().find(
    (u) => String(u.cid) === key || u.username.toLowerCase() === key || u.email.toLowerCase() === key,
  )
  // 先校验密码、再判断封禁：否则不需要密码就能探测出某个 CID/用户名/邮箱是否注册、是否被封
  if (!user || !bcrypt.compareSync(String(password), user.passwordHash)) {
    // 账号还没完成邮箱验证（注册信息处于待确认状态）时，给出明确提示
    const pendingHit = [...pendingRegisters.values()].find(
      (p) =>
        Date.now() <= p.expire &&
        (String(p.cid) === key || p.username.toLowerCase() === key || p.email.toLowerCase() === key),
    )
    if (pendingHit) {
      return json(res, 400, { status: 'EMAIL_NOT_VERIFIED', message: '邮箱未验证，请先点击验证邮件中的链接完成注册' })
    }
    return json(res, 400, { status: 'WRONG_USERNAME_OR_PASSWORD', message: '用户名或密码错误' })
  }
  if ((user.rating ?? 1) < 0) {
    return json(res, 403, { status: 'ACCOUNT_BANNED', message: '该账号已被封禁（STS），无法登入' })
  }
  const token = jwt.sign({ cid: user.cid }, config.jwtSecret, { expiresIn: '7d' })
  return json(res, 200, {
    status: 'LOGIN_SUCCESS',
    message: '登录成功',
    data: { token, flush_token: '', user: publicUser(user) },
  })
})

// 当前用户信息（正式版见下方管理权限段落，含 adminPerms 字段）

// 找回密码第一步：校验邮箱并发送确认链接邮件
route('POST', '/api/users/password_reset/request', async (req, res, body) => {
  const { email } = body || {}
  if (!isEmail(email)) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '参数不合法' })
  if (String(email).length > 120) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '邮箱地址过长' })
  const user = loadUsers().find((u) => u.email.toLowerCase() === email.toLowerCase())
  if (!user) {
    // 不暴露邮箱是否存在
    return json(res, 200, { status: 'SEND_EMAIL_SUCCESS', message: '邮件发送成功', data: { email } })
  }
  // 同一邮箱 60 秒内只发一封、每小时最多 10 封（防止借找回接口轰炸邮箱）
  const issued = issueCode(email, user.cid, 'reset')
  if (!issued.ok) return json(res, 400, { status: 'EMAIL_SEND_INTERVAL', message: issued.message })
  const token = signLinkToken({ uid: String(user.cid), email: email.toLowerCase(), purpose: 'reset' })
  const link = `${config.siteUrl}/reset-password?token=${token}`

  try {
    await sendMail(email, 'Flycleard·FCE 重置密码', buildResetEmail(email, link, '15 分钟'))
  } catch (err) {
    refundCode(email, 'reset')
    console.error('[SMTP] 发送失败:', err.message)
    return json(res, 502, { status: 'SEND_EMAIL_FAIL', message: '邮件发送失败，请稍后重试' })
  }
  const data = { email }
  if (config.devExposeCode) data.devLink = link
  return json(res, 200, { status: 'SEND_EMAIL_SUCCESS', message: '邮件发送成功', data })
})

// 找回密码第二步（校验）：网页展示前先校验链接有效性
route('POST', '/api/users/password_reset/check', async (req, res, body) => {
  const { token } = body || {}
  const check = verifyLinkToken(token, 'reset')
  if (!check.ok) return json(res, 400, { status: 'LINK_INVALID', message: check.message })
  const user = loadUsers().find((u) => u.email.toLowerCase() === check.payload.email)
  if (!user) return json(res, 400, { status: 'LINK_INVALID', message: '链接无效或账号不存在' })
  return json(res, 200, { status: 'SUCCESS', message: 'ok', data: { email: user.email, cid: user.cid } })
})

// 找回密码第三步：确认后设置新密码（立即生效）
route('POST', '/api/users/password_reset/confirm', async (req, res, body) => {
  const { token, new_password } = body || {}
  if (!new_password || String(new_password).length < 6) {
    return json(res, 400, { status: 'WEAK_PASSWORD', message: '新密码至少 6 位' })
  }
  if (Buffer.byteLength(String(new_password), 'utf8') > 72) {
    return json(res, 400, { status: 'ILLEGAL_PARAM', message: '新密码过长（最多 72 字节）' })
  }
  const check = verifyLinkToken(token, 'reset')
  if (!check.ok) return json(res, 400, { status: 'LINK_INVALID', message: check.message })

  const users = loadUsers()
  const user = users.find((u) => u.email.toLowerCase() === check.payload.email)
  if (!user) return json(res, 400, { status: 'USER_NOT_FOUND', message: '账号不存在' })

  user.passwordHash = bcrypt.hashSync(String(new_password), 10)
  user.pwdChangedAt = Date.now() // 重置后，此前签发的登录态全部作废
  saveUsers(users)
  // 重置链接一次性消耗：确认成功后即作废
  if (check.payload.n) consumedNonces.add(check.payload.n)
  return json(res, 200, { status: 'PASSWORD_RESET_SUCCESS', message: '密码重置成功', data: true })
})

/* ---------------- 在线客户端（连飞链路接入后由 FSD 数据填充） ---------------- */
route('GET', '/api/online', async (req, res) => {
  // 实时数据来自 Go FSD 服务器（连飞链路）；FSD 未启动时返回空态
  const online = await fsdApi('/online')
  if (online) return json(res, 200, ok('ok', online))
  return json(res, 200, ok('ok', {
    pilots: [],
    atc: [],
    updatedAt: new Date().toISOString(),
    linked: false,
  }))
})

/* ---------------- 统计 / 公告 / 天气代理 ---------------- */

// 仪表盘首页统计：注册用户数 + 在线数（来自 FSD 连飞链路，未接入时为 0）+ 排行榜（按连线记录聚合）
route('GET', '/api/stats', async (req, res) => {
  const users = loadUsers()
  const online = await fsdApi('/online')
  const minutesByUser = (type) => {
    const byUser = {}
    for (const h of loadHistory()) {
      if (h.type !== type) continue
      ;(byUser[h.cid] = byUser[h.cid] || []).push(h)
    }
    const m = {}
    for (const [cid, list] of Object.entries(byUser)) m[cid] = unionMinutes(list)
    return m
  }
  const pilotMin = minutesByUser('pilot')
  const atcMin = minutesByUser('atc')
  // 管制室人数 = 飞控权限 S1 及以上的注册成员数
  const atcRoom = users.filter((u) => (u.rating || 0) >= 2).length
  return json(res, 200, ok('ok', {
    userCount: users.length,
    atcRoom,
    pilotsOnline: online ? online.pilots.length : 0,
    atcOnline: online ? online.atc.length : 0,
    topPilots: users
      .map((u) => ({ cid: u.cid, username: u.username, minutes: pilotMin[u.cid] || 0 }))
      .sort((a, b) => b.minutes - a.minutes)
      .slice(0, 8),
    topAtc: users
      .map((u) => ({ cid: u.cid, username: u.username, minutes: atcMin[u.cid] || 0 }))
      .sort((a, b) => b.minutes - a.minutes)
      .slice(0, 8),
  }))
})

// 系统通告（data/announcements.json）：level 程度（重要/普通），首页只展示程度+标题，点击看全文
const ANNOUNCE_FILE = path.join(DATA_DIR, 'announcements.json')

function loadAnnouncements() {
  try {
    const list = JSON.parse(fs.readFileSync(ANNOUNCE_FILE, 'utf8'))
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

// 定向公告的接收人列表（邮箱或 CID，逗号/分号/空格分隔），统一小写
function annAudience(a) {
  return String(a.audience || '').split(/[,，;\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean)
}

route('GET', '/api/announcements', async (req, res) => {
  const now = Date.now()
  // 定向公告只对接收人本人可见（按登录账号的 CID / 邮箱匹配）；未登录只能看到全站公告
  const viewer = authUser(req)
  const meIds = viewer ? [String(viewer.cid), String(viewer.email || '').toLowerCase()] : []
  const list = loadAnnouncements()
    .filter((a) => !a.expireAt || a.expireAt > now) // 过期的不再展示
    .filter((a) => {
      const who = annAudience(a)
      return !who.length || who.some((w) => meIds.includes(w))
    })
    .sort((a, b) => (Number(b.pinned) - Number(a.pinned)) || (b.time - a.time))
    // 接收人名单不对外返回（里面可能含其他接收人的邮箱）
    .map(({ audience, ...rest }) => rest)
  return json(res, 200, ok('ok', list))
})

// 管理端：全部公告（含已过期的、定向给别人的），供公告管理列表使用
route('GET', '/api/admin/announcements', async (req, res) => {
  const actor = authUser(req)
  if (!requirePerm(ADMIN_PERMS.ANNOUNCE_MANAGE)(req, res, actor)) return
  const list = loadAnnouncements().sort((a, b) => (Number(b.pinned) - Number(a.pinned)) || (b.time - a.time))
  return json(res, 200, ok('ok', list))
})

// 公告管理：新增 / 修改 / 删除
route('POST', '/api/admin/announcements', async (req, res, body) => {
  const actor = authUser(req)
  if (!requirePerm(ADMIN_PERMS.ANNOUNCE_MANAGE)(req, res, actor)) return
  const { title, content, level, category, expireAt, pinned, audience } = body || {}
  if (!title || !content) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '标题和内容不能为空' })
  const list = loadAnnouncements()
  const item = {
    id: crypto.randomUUID(),
    title: String(title),
    content: String(content),
    level: ['普通', '重要', '严重'].includes(level) ? level : '普通',
    category: String(category || '全站'),
    expireAt: expireAt ? Number(expireAt) : null, // null = 永久
    pinned: !!pinned,
    audience: String(audience || ''),
    time: Date.now(),
  }
  list.unshift(item)
  fs.writeFileSync(ANNOUNCE_FILE, JSON.stringify(list, null, 2), 'utf8')
  writeAudit(actor, '发布公告', `[${item.level}] ${item.title}`)
  return json(res, 200, ok('公告已发布', item))
})

route('PUT', '/api/admin/announcements/:id', async (req, res, body) => {
  const actor = authUser(req)
  if (!requirePerm(ADMIN_PERMS.ANNOUNCE_MANAGE)(req, res, actor)) return
  const id = req.url.match(/\/api\/admin\/announcements\/([^/]+)/)?.[1]
  const list = loadAnnouncements()
  const item = list.find((a) => a.id === id)
  if (!item) return json(res, 404, { status: 'NOT_FOUND', message: '公告不存在' })
  const { title, content, level, category, expireAt, pinned, audience } = body || {}
  if (title) item.title = String(title)
  if (content) item.content = String(content)
  if (level !== undefined && ['普通', '重要', '严重'].includes(level)) item.level = level
  if (category !== undefined) item.category = String(category)
  if (expireAt !== undefined) item.expireAt = expireAt ? Number(expireAt) : null
  if (pinned !== undefined) item.pinned = !!pinned
  if (audience !== undefined) item.audience = String(audience)
  fs.writeFileSync(ANNOUNCE_FILE, JSON.stringify(list, null, 2), 'utf8')
  writeAudit(actor, '修改公告', item.title)
  return json(res, 200, ok('公告已更新', item))
})

route('DELETE', '/api/admin/announcements/:id', async (req, res) => {
  const actor = authUser(req)
  if (!requirePerm(ADMIN_PERMS.ANNOUNCE_MANAGE)(req, res, actor)) return
  const id = req.url.match(/\/api\/admin\/announcements\/([^/]+)/)?.[1]
  const list = loadAnnouncements()
  const idx = list.findIndex((a) => a.id === id)
  if (idx === -1) return json(res, 404, { status: 'NOT_FOUND', message: '公告不存在' })
  const removed = list.splice(idx, 1)[0]
  fs.writeFileSync(ANNOUNCE_FILE, JSON.stringify(list, null, 2), 'utf8')
  writeAudit(actor, '删除公告', removed.title)
  return json(res, 200, ok('公告已删除', true))
})

/* ---------------- 权限体系（参照 SimpleFSD 权限位思路，本站自管） ---------------- */
// 平台管理权限位掩码：拥有对应位才可使用对应管理功能
const ADMIN_PERMS = {
  ADMIN_ENTRY: 1,       // 进入管理面板
  USER_VIEW: 2,         // 可以查看用户
  USER_PERM_EDIT: 256,  // 可以修改用户权限
  FSD_PERM_VIEW: 512,   // 可以查看用户飞控权限
  FSD_PERM_EDIT: 4,     // 可以更改用户飞控权限
  ONLINE_VIEW: 8,       // 可以查看在线用户管理
  ONLINE_MSG: 16,       // 可以进行在线管理的广播
  ONLINE_KILL: 32,      // 可以进行在线管理的踢出
  ACTIVITY_VIEW: 1024,  // 可以查看活动
  ACTIVITY_MANAGE: 128, // 可以管理活动
  AUDIT_VIEW: 64,       // 可以查看审计日志
  ANNOUNCE_MANAGE: 2048, // 公告管理
  TICKET_MANAGE: 4096,   // 工单管理
  RECORD_MANAGE: 8192,   // 履历管理
  ATC_APP_MANAGE: 16384, // 管制申请管理
}
const ADMIN_PERMS_ALL = Object.values(ADMIN_PERMS).reduce((a, b) => a | b, 0)

// 管制等级（与 SimpleFSD/fsd-doc rating 一致）
const RATINGS = [
  { id: -1, short: 'STS', long: 'Suspended（封禁）' },
  { id: 1, short: 'OBS', long: 'Observer' },
  { id: 2, short: 'S1', long: 'Ground/Delivery' },
  { id: 3, short: 'S2', long: 'Tower Controller' },
  { id: 4, short: 'S3', long: 'TMA Controller' },
  { id: 5, short: 'C1', long: 'Enroute Controller' },
  { id: 6, short: 'C2', long: 'Controller 2 (not in use)' },
  { id: 7, short: 'C3', long: 'Senior Controller' },
  { id: 8, short: 'I1', long: 'Instructor 1' },
  { id: 9, short: 'I2', long: 'Instructor 2' },
  { id: 10, short: 'I3', long: 'Instructor 3' },
  { id: 11, short: 'SUP', long: 'Supervisor' },
  { id: 12, short: 'ADM', long: 'Administrator' },
]

function authUser(req) {
  const auth = req.headers.authorization || ''
  const token = auth.replace(/^Bearer\s+/i, '')
  let payload
  try {
    payload = jwt.verify(token, config.jwtSecret)
  } catch {
    return null
  }
  const user = loadUsers().find((u) => u.cid === payload.cid) || null
  if (user && (user.rating ?? 1) < 0) return null // STS 封禁：会话立即失效，强制退出登入
  // 改密/重置密码之前签发的登录态作废（留 2 秒时钟余量）
  if (user && user.pwdChangedAt && (payload.iat || 0) * 1000 < user.pwdChangedAt - 2000) return null
  return user
}

function hasPerm(user, perm) {
  return !!user && ((user.adminPerms || 0) & perm) === perm
}

function requirePerm(perm) {
  return (req, res, user) => {
    if (!user) {
      json(res, 401, { status: 'UNAUTHORIZED', message: '未登录' })
      return false
    }
    if (!hasPerm(user, perm)) {
      json(res, 403, { status: 'FORBIDDEN', message: '没有执行此操作的权限' })
      return false
    }
    return true
  }
}

/* ---------------- 审计日志（管理操作自动记录） ---------------- */
const AUDIT_FILE = path.join(DATA_DIR, 'audit.json')

function loadAudit() {
  try {
    return JSON.parse(fs.readFileSync(AUDIT_FILE, 'utf8'))
  } catch {
    return []
  }
}
function saveAudit(list) {
  fs.writeFileSync(AUDIT_FILE, JSON.stringify(list, null, 2), 'utf8')
}
function writeAudit(actor, action, detail) {
  const list = loadAudit()
  list.unshift({
    time: new Date().toISOString(),
    actorCid: actor.cid,
    actorName: actor.username,
    action,
    detail: detail || '',
  })
  saveAudit(list.slice(0, 500))
}

/* ---------------- 连飞地图数据（区域边界/机场） ---------------- */
const MAP_DIR = path.join(DATA_DIR, 'map')
const mapCache = new Map()

function loadMapJson(name) {
  if (!mapCache.has(name)) {
    try {
      mapCache.set(name, JSON.parse(fs.readFileSync(path.join(MAP_DIR, name), 'utf8')))
    } catch {
      mapCache.set(name, null)
    }
  }
  return mapCache.get(name)
}

// 管制区域边界（FIR/CTR，GeoJSON，1102 个区域）
route('GET', '/api/map/boundaries', async (req, res) => {
  const geo = loadMapJson('Boundaries.geojson')
  if (!geo) return json(res, 500, { status: 'DATA_MISSING', message: '区域数据缺失' })
  return json(res, 200, ok('ok', geo))
})

// 进近（TRACON）边界
route('GET', '/api/map/tracon', async (req, res) => {
  const geo = loadMapJson('TRACONBoundaries.geojson')
  if (!geo) return json(res, 500, { status: 'DATA_MISSING', message: '进近数据缺失' })
  return json(res, 200, ok('ok', geo))
})

// FIR 边界（.dat → GeoJSON）
route('GET', '/api/map/fir', async (req, res) => {
  if (!mapCache.has('fir')) {
    try {
      const lines = fs.readFileSync(path.join(MAP_DIR, 'FIRBoundaries.dat'), 'utf8').split(/\r?\n/)
      const features = []
      let cur = null
      for (const line of lines) {
        if (!line.trim()) continue
        const parts = line.split('|')
        if (parts.length > 4 && !Number.isNaN(Number(parts[3]))) {
          // 新 FIR 头：ICAO|oceanic|?|点数|labelLat|labelLon|...
          if (cur) features.push(cur)
          cur = {
            type: 'Feature',
            properties: { id: parts[0], oceanic: parts[1] === '1', labelLat: Number(parts[4]), labelLon: Number(parts[5]) },
            geometry: { type: 'Polygon', coordinates: [[]] },
          }
        } else if (cur && parts.length === 2) {
          const lat = Number(parts[0])
          const lon = Number(parts[1])
          if (!Number.isNaN(lat) && !Number.isNaN(lon)) cur.geometry.coordinates[0].push([lon, lat])
        }
      }
      if (cur) features.push(cur)
      // 闭合多边形
      for (const f of features) {
        const ring = f.geometry.coordinates[0]
        if (ring.length > 2) {
          const first = ring[0]
          const last = ring[ring.length - 1]
          if (first[0] !== last[0] || first[1] !== last[1]) ring.push([...first])
        }
      }
      mapCache.set('fir', { type: 'FeatureCollection', features })
    } catch (err) {
      mapCache.set('fir', null)
    }
  }
  const geo = mapCache.get('fir')
  if (!geo) return json(res, 500, { status: 'DATA_MISSING', message: 'FIR 数据解析失败' })
  return json(res, 200, ok('ok', geo))
})

// 机场列表（VATSpy.dat [Airports] 段）
/* ---------------- 气象雷达瓦片代理（RainViewer，公开免费、无 API Key） ----------------
   已移除 OpenWeather 云图/降水瓦片：本项目不再依赖任何需要 API Key 的天气服务。
   前端只读本服务器；服务器按 10 分钟 TTL 缓存瓦片。
   雷达帧路径来自 api.rainviewer.com/public/weather-maps.json，5 分钟刷新。 */
const WX_LAYERS = new Set(['radar'])
const WX_TTL_MS = 10 * 60 * 1000
const wxTileCache = new Map() // 'layer/z/x/y' -> { at, buf }

/* RainViewer 最新雷达帧路径（5 分钟刷新） */
let rvFrame = { at: 0, path: '' }
async function radarFramePath() {
  if (rvFrame.path && Date.now() - rvFrame.at < 5 * 60 * 1000) return rvFrame.path
  try {
    const meta = await fetch('https://api.rainviewer.com/public/weather-maps.json', { signal: AbortSignal.timeout(8000) }).then((r) => r.json())
    // 只取实测回波的最后一张：nowcast 是未来预报帧，拼在后面会把"预报"当成实时雷达显示
    const last = (meta?.radar?.past || []).at(-1) || (meta?.radar?.nowcast || []).at(-1)
    if (last?.path) rvFrame = { at: Date.now(), path: last.path }
  } catch { /* 保持旧路径 */ }
  return rvFrame.path || null
}

// 气象雷达瓦片：/api/weather/tile/radar/3/6/3
route('GET', '/api/weather/tile/:layer/:z/:x/:y', async (req, res) => {
  const m = req.url.match(/\/api\/weather\/tile\/([a-z_]+)\/(\d+)\/(\d+)\/(\d+)/)
  if (!m) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '瓦片参数不合法' })
  const [, layer, zs, xs, ys] = m
  const z = Number(zs)
  const x = Number(xs)
  const y = Number(ys)
  if (!WX_LAYERS.has(layer)) return json(res, 404, { status: 'NOT_FOUND', message: '不支持的天气图层' })
  if (z > 6) {
    // 只缓存低层级全球视图，避免瓦片数暴涨
    res.writeHead(204)
    return res.end()
  }
  const key = `${layer}/${z}/${x}/${y}`
  const hit = wxTileCache.get(key)
  const fresh = hit && Date.now() - hit.at < WX_TTL_MS
  if (fresh) {
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=600', 'Access-Control-Allow-Origin': '*' })
    return res.end(hit.buf)
  }
  try {
    const framePath = await radarFramePath()
    if (!framePath) {
      res.writeHead(204)
      return res.end()
    }
    const upstream = `https://tilecache.rainviewer.com${framePath}/256/${z}/${x}/${y}/4/1_1.png`
    const up = await fetch(upstream, {
      signal: AbortSignal.timeout(10000),
    })
    if (!up.ok) {
      if (hit) {
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=120', 'Access-Control-Allow-Origin': '*' })
        return res.end(hit.buf)
      }
      res.writeHead(204)
      return res.end()
    }
    const buf = Buffer.from(await up.arrayBuffer())
    wxTileCache.set(key, { at: Date.now(), buf })
    if (wxTileCache.size > 4000) {
      const oldest = [...wxTileCache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, wxTileCache.size - 4000)
      for (const [k] of oldest) wxTileCache.delete(k)
    }
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=600', 'Access-Control-Allow-Origin': '*' })
    return res.end(buf)
  } catch {
    if (hit) {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=120', 'Access-Control-Allow-Origin': '*' })
      return res.end(hit.buf)
    }
    res.writeHead(204)
    return res.end()
  }
})

// 天气图层元信息（前端展示/调试用）
route('GET', '/api/weather/layers', async (req, res) => {
  return json(res, 200, ok('ok', {
    layers: [...WX_LAYERS],
    ttlMinutes: WX_TTL_MS / 60000,
    cachedTiles: wxTileCache.size,
  }))
})
// OSM 机场细则代理（浏览器直连 Overpass 在大陆极慢/被墙，改由服务器取数；不落盘，只内存短暂缓存）
// 实测：osm.ch 最快最稳（1s 内）；主站偶发限流；kumi/private 常超时
// 全局实例优先（osm.ch 是瑞士区域库，中国区域为空）；空结果继续尝试下一个
const OSM_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.osm.ch/api/interpreter',
]
const osmCache = new Map() // key: bbox -> { at, elements }

route('GET', '/api/map/osm-airport', async (req, res) => {
  const q = new URL(req.url, 'http://x').searchParams
  const w = Number(q.get('w'))
  const s2 = Number(q.get('s'))
  const e = Number(q.get('e'))
  const n = Number(q.get('n'))
  if (![w, s2, e, n].every((v) => Number.isFinite(v))) {
    return json(res, 400, { status: 'ILLEGAL_PARAM', message: 'bbox 不合法' })
  }
  const key = [w, s2, e, n].map((v) => v.toFixed(3)).join(',')
  const hit = osmCache.get(key)
  if (hit && Date.now() - hit.at < 30 * 60 * 1000) {
    return json(res, 200, ok('ok', { elements: hit.elements, cached: true }))
  }
  const bbox = `${s2},${w},${n},${e}` // Overpass: (south,west,north,east)
  const query = `[out:json][timeout:70];
(
  way["aeroway"~"^(runway|taxiway)$"](${bbox});
  way["building"="terminal"](${bbox});
  node["aeroway"="gate"](${bbox});
);
out geom tags;`
  // 查询写临时文件，交给 curl 发（--data-urlencode 从文件读，避免参数过长）
  const tmpFile = path.join(os.tmpdir(), `flycleard-osm-${crypto.randomUUID()}.txt`)
  try {
    fs.writeFileSync(tmpFile, query, 'utf8')
  } catch {
    return json(res, 500, { status: 'INTERNAL_ERROR', message: '临时文件写入失败' })
  }
  const curlOnce = (ep, timeoutSec) => new Promise((resolve) => {
    execFile('curl', ['-s', '-m', String(timeoutSec), '--data-urlencode', `data@${tmpFile}`, '-H', 'User-Agent: Flycleard/1.0', ep],
      { maxBuffer: 32 * 1024 * 1024 },
      (err, stdout) => {
        if (err) return resolve(null)
        try { resolve(JSON.parse(stdout)) } catch { resolve(null) }
      })
  })

  let elements = null
  for (const ep of OSM_MIRRORS) {
    const j = await curlOnce(ep, 70)
    if (j && Array.isArray(j.elements) && j.elements.length) {
      elements = j.elements
      break
    }
    if (j && Array.isArray(j.elements) && !elements) elements = [] // 记住“能连通但为空”，继续试其他镜像
  }
  try { fs.unlinkSync(tmpFile) } catch {}
  if (elements) {
      const mapped = elements.map((el) => ({
        type: el.type,
        id: el.id,
        tags: {
          aeroway: el.tags?.aeroway,
          building: el.tags?.building,
          ref: el.tags?.ref,
          width: el.tags?.width,
          height: el.tags?.height,
          levels: el.tags?.['building:levels'],
        },
        geometry: el.geometry || (el.lon !== undefined ? null : undefined),
        lon: el.lon,
        lat: el.lat,
      }))
      osmCache.set(key, { at: Date.now(), elements: mapped })
      if (osmCache.size > 60) {
        // 只保留最近的 60 个 bbox
        const oldest = [...osmCache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, osmCache.size - 60)
        for (const [k] of oldest) osmCache.delete(k)
      }
      return json(res, 200, ok('ok', { elements: mapped, cached: false }))
  }
  return json(res, 502, { status: 'OSM_UNAVAILABLE', message: 'OSM 数据源暂时不可用，请稍后重试' })
})

route('GET', '/api/map/airports', async (req, res) => {
  if (!mapCache.has('airports')) {
    const airports = []
    let inSection = false
    try {
      for (const line of fs.readFileSync(path.join(MAP_DIR, 'VATSpy.dat'), 'utf8').split(/\r?\n/)) {
        if (line.startsWith('[Airports]')) { inSection = true; continue }
        if (inSection && line.startsWith('[')) break
        if (!inSection || !line.trim() || line.startsWith(';')) continue
        const p = line.split('|')
        if (p.length >= 6) {
          airports.push({ icao: p[0], name: p[1], lat: Number(p[2]), lon: Number(p[3]), iata: p[4], fir: p[5] })
        }
      }
    } catch {
      airports.length = 0
    }
    mapCache.set('airports', airports)
  }
  return json(res, 200, ok('ok', mapCache.get('airports')))
})

/* ---------------- 连线记录（个人中心；由 FSD 实时同步写入） ---------------- */
const HISTORY_FILE = path.join(DATA_DIR, 'history.json')

function loadHistory() {
  try {
    return JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'))
  } catch {
    return []
  }
}

function appendHistory(rec) {
  const list = loadHistory()
  list.push(rec)
  fs.writeFileSync(HISTORY_FILE, JSON.stringify(list, null, 2), 'utf8')
}

/* 把一组 [start,end] 区间合并成并集，返回总分钟数
   —— 同一账号可能同时用多个呼号（例如 AI 交通），时长不能简单相加 */
function unionMinutes(records) {
  const spans = records
    .map((r) => [Number(r.logon) || 0, Number(r.off) || 0])
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0])
  let total = 0
  let curStart = null
  let curEnd = null
  for (const [a, b] of spans) {
    if (curStart === null) {
      curStart = a
      curEnd = b
      continue
    }
    if (a <= curEnd) {
      curEnd = Math.max(curEnd, b) // 有重叠 → 合并
    } else {
      total += curEnd - curStart
      curStart = a
      curEnd = b
    }
  }
  if (curStart !== null) total += curEnd - curStart
  return Math.round(total / 60000)
}

/* ---------------- FSD 实时同步：轮询在线列表 → 派生上/下线事件 ----------------
   每 10 秒拉一次 FSD /online，与本进程缓存的会话做差分：
   - 新出现的呼号 = 上线（记 firstSeen）
   - 消失的呼号 = 下线（写入 history.json，时长 = firstSeen ~ lastSeen）
   会话持久化到 fsd_sessions.json，后端重启后不丢在线中的记录 */
const SESSIONS_FILE = path.join(DATA_DIR, 'fsd_sessions.json')
const FSD_POLL_MS = 10000

const fsdSessions = new Map() // callsign -> { cid, type, firstSeen, lastSeen }

function persistSessions() {
  fs.writeFileSync(SESSIONS_FILE, JSON.stringify(Object.fromEntries(fsdSessions), null, 2), 'utf8')
}

function endSession(callsign, s, offMs) {
  const minutes = Math.max(1, Math.round(((offMs ?? s.lastSeen) - s.firstSeen) / 60000))
  appendHistory({
    callsign, cid: s.cid, type: s.type,
    logon: s.firstSeen, off: offMs ?? s.lastSeen,
    route: s.dep && s.arr ? `${s.dep} - ${s.arr}` : '',
    dep: s.dep || '',
    arr: s.arr || '',
    aircraft: s.aircraft || '',
    minutes,
  })
}

try {
  for (const [cs, s] of Object.entries(JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8')))) {
    if (Date.now() - s.lastSeen > 30 * 60000) {
      endSession(cs, s) // 后端停了很久：这批会话按最后可见时间落库
    } else {
      fsdSessions.set(cs, s)
    }
  }
} catch { /* 首次运行无会话文件 */ }

let fsdSyncBusy = false
async function fsdSyncTick() {
  if (fsdSyncBusy || !FSD_HTTP.base) return
  fsdSyncBusy = true
  try {
    const online = await fsdApi('/online')
    if (online) {
      const now = Date.now()
      const current = new Map()
      for (const c of [...(online.pilots || []), ...(online.atc || [])]) {
        current.set(c.callsign, { cid: c.cid, type: c.type === 'atc' ? 'atc' : 'pilot', dep: c.dep, arr: c.arr, aircraft: c.aircraft })
      }
      for (const [cs, s] of current) {
        // 飞行计划可能在登录后才提交，每次都刷新
        const sess = fsdSessions.get(cs)
        const fp = { dep: s.dep || '', arr: s.arr || '', aircraft: s.aircraft || '' }
        if (sess) {
          sess.lastSeen = now
          Object.assign(sess, fp)
        } else {
          fsdSessions.set(cs, { ...s, ...fp, firstSeen: now, lastSeen: now })
        }
      }
      for (const [cs, s] of [...fsdSessions]) {
        if (!current.has(cs)) {
          endSession(cs, s, now)
          fsdSessions.delete(cs)
        }
      }
      persistSessions()
    }
  } catch { /* FSD 未启动等，下一轮再试 */ }
  fsdSyncBusy = false
}
setInterval(fsdSyncTick, FSD_POLL_MS)

// 用户连线历史：最近记录 + 按呼号汇总 + 总时长统计
route('GET', '/api/users/history', async (req, res) => {
  const user = authUser(req)
  if (!user) return json(res, 401, { status: 'UNAUTHORIZED', message: '未登录' })
  const all = loadHistory()
  const mine = all.filter((h) => h.cid === user.cid).sort((a, b) => b.logon - a.logon)

  // 同一时间段内并发多条连接只算一次（避免 AI 交通等重复累加）
  const pilotMinutes = unionMinutes(mine.filter((h) => h.type === 'pilot'))
  const atcMinutes = unionMinutes(mine.filter((h) => h.type === 'atc'))
  const totalMinutes = unionMinutes(mine)

  // 按呼号汇总累计时长
  const byCallsign = {}
  for (const h of mine) {
    ;(byCallsign[h.callsign] = byCallsign[h.callsign] || []).push(h)
  }
  const summary = Object.entries(byCallsign)
    .map(([callsign, list]) => ({ callsign, minutes: unionMinutes(list) }))
    .sort((a, b) => b.minutes - a.minutes)
    .slice(0, 10)

  return json(res, 200, ok('ok', {
    totalMinutes,
    pilotMinutes,
    atcMinutes,
    recent: mine.slice(0, 10),
    pilotRecent: mine.filter((h) => h.type === 'pilot').slice(0, 10),
    atcRecent: mine.filter((h) => h.type === 'atc').slice(0, 10),
    summary,
  }))
})

/* ---------------- 工单系统（编号/类型/附件/单次回复/停止接收） ---------------- */
const TICKETS_FILE = path.join(DATA_DIR, 'tickets.json')
const TICKET_FILES_DIR = path.join(DATA_DIR, 'ticket_files')
if (!fs.existsSync(TICKET_FILES_DIR)) fs.mkdirSync(TICKET_FILES_DIR, { recursive: true })
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json')

function loadTickets() {
  try {
    const list = JSON.parse(fs.readFileSync(TICKETS_FILE, 'utf8'))
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}
function saveTickets(list) {
  fs.writeFileSync(TICKETS_FILE, JSON.stringify(list, null, 2), 'utf8')
}

function ticketSettings() {
  try {
    return JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'))
  } catch {
    return { ticketOpen: true }
  }
}
function saveSettings(obj) {
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(obj, null, 2), 'utf8')
}

const TICKET_TYPES = ['建议', 'Bug反馈', '投诉', '表扬', '其他']

// 工单编号：FCE-20261114-01（按天递增；日期按北京时间取，不依赖服务器时区）
function nextTicketNo(list) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
  const get = (t) => parts.find((p) => p.type === t)?.value || ''
  const day = `${get('year')}${get('month')}${get('day')}`
  const n = list.filter((t) => String(t.no || '').startsWith(`FCE-${day}-`)).length + 1
  return `FCE-${day}-${String(n).padStart(2, '0')}`
}

// 用户：新建工单（附件 ≤3 个、单个 ≤10MB，base64 上传后落盘）
route('POST', '/api/tickets', async (req, res, body) => {
  const user = authUser(req)
  if (!user) return json(res, 401, { status: 'UNAUTHORIZED', message: '未登录' })
  if (!ticketSettings().ticketOpen) return json(res, 400, { status: 'TICKET_CLOSED', message: '工单通道已停止接收，请稍后再试' })
  const { type, title, content, attachments } = body || {}
  if (!TICKET_TYPES.includes(type)) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '请选择工单类型' })
  if (!title || !content) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '标题和内容不能为空' })
  if (String(title).length > 100) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '标题过长' })
  if (String(content).length > 4000) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '详细描述最多 4000 字' })
  const atts = []
  if (Array.isArray(attachments) && attachments.length) {
    if (attachments.length > 3) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '附件最多 3 个' })
    for (const a of attachments) {
      if (!a?.name || !a?.b64) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '附件数据不完整' })
      const buf = Buffer.from(String(a.b64), 'base64')
      if (buf.length > 10 * 1024 * 1024) return json(res, 400, { status: 'ILLEGAL_PARAM', message: `附件 ${a.name} 超过 10MB` })
      atts.push({ name: String(a.name).slice(0, 120), size: buf.length, data: buf })
    }
  }
  const list = loadTickets()
  const id = crypto.randomUUID()
  const item = {
    id,
    no: nextTicketNo(list),
    cid: user.cid,
    username: user.username,
    type,
    title: String(title),
    content: String(content),
    attachments: atts.map((a, i) => ({ name: a.name, size: a.size, file: `${id}_${i}` })),
    status: 'unanswered',
    createdAt: Date.now(),
    reply: null,
  }
  list.unshift(item)
  saveTickets(list)
  atts.forEach((a, i) => fs.writeFileSync(path.join(TICKET_FILES_DIR, `${id}_${i}`), a.data))
  writeAudit(user, '提交工单', `[${type}] ${item.title}（${item.no}）`)
  return json(res, 200, ok('工单已提交', { id: item.id, no: item.no }))
})

// 用户：我的工单
route('GET', '/api/tickets', async (req, res) => {
  const user = authUser(req)
  if (!user) return json(res, 401, { status: 'UNAUTHORIZED', message: '未登录' })
  const mine = loadTickets().filter((t) => t.cid === user.cid)
  return json(res, 200, ok('ok', mine))
})

// 附件下载（仅工单所有者或工单管理权限）
route('GET', '/api/ticket-files/:id/:idx', async (req, res) => {
  const user = authUser(req)
  if (!user) return json(res, 401, { status: 'UNAUTHORIZED', message: '未登录' })
  const m = req.url.match(/\/api\/ticket-files\/([0-9a-f-]+)\/(\d+)/)
  if (!m) return json(res, 404, { status: 'NOT_FOUND', message: '附件不存在' })
  const list = loadTickets()
  const item = list.find((t) => t.id === m[1])
  if (!item) return json(res, 404, { status: 'NOT_FOUND', message: '工单不存在' })
  if (item.cid !== user.cid && !((user.adminPerms || 0) & ADMIN_PERMS.TICKET_MANAGE)) {
    return json(res, 403, { status: 'FORBIDDEN', message: '无权下载该附件' })
  }
  const att = (item.attachments || [])[Number(m[2])]
  if (!att) return json(res, 404, { status: 'NOT_FOUND', message: '附件不存在' })
  const fp = path.join(TICKET_FILES_DIR, att.file)
  if (!fs.existsSync(fp)) return json(res, 404, { status: 'NOT_FOUND', message: '附件不存在' })
  const raw = fs.readFileSync(fp)
  res.writeHead(200, {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(att.name)}`,
  })
  return res.end(raw)
})

// 工单通道开关（对所有人可见状态，管理端切换）
route('GET', '/api/ticket-settings', async (req, res) => {
  return json(res, 200, ok('ok', { open: ticketSettings().ticketOpen }))
})

route('POST', '/api/admin/tickets/settings', async (req, res, body) => {
  const actor = authUser(req)
  if (!requirePerm(ADMIN_PERMS.TICKET_MANAGE)(req, res, actor)) return
  const open = !!body?.open
  const st = ticketSettings()
  st.ticketOpen = open
  saveSettings(st)
  writeAudit(actor, open ? '恢复工单接收' : '停止工单接收', '')
  return json(res, 200, ok(open ? '已恢复接收' : '已停止接收', { open }))
})

// 管理：全部工单
route('GET', '/api/admin/tickets', async (req, res) => {
  const actor = authUser(req)
  if (!requirePerm(ADMIN_PERMS.TICKET_MANAGE)(req, res, actor)) return
  return json(res, 200, ok('ok', loadTickets()))
})

// 管理：回复工单（每个工单仅一次）
route('POST', '/api/admin/tickets/:id/reply', async (req, res, body) => {
  const actor = authUser(req)
  if (!requirePerm(ADMIN_PERMS.TICKET_MANAGE)(req, res, actor)) return
  const id = req.url.match(/\/api\/admin\/tickets\/([^/]+)\/reply/)?.[1]
  const list = loadTickets()
  const item = list.find((t) => t.id === id)
  if (!item) return json(res, 404, { status: 'NOT_FOUND', message: '工单不存在' })
  if (item.reply) return json(res, 400, { status: 'ALREADY_REPLIED', message: '该工单已回复过，只能回复一次' })
  if (!body?.text) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '回复内容不能为空' })
  item.reply = { text: String(body.text), time: Date.now(), by: actor.username }
  item.status = 'answered'
  saveTickets(list)
  // 回复后邮件通知提交人（失败不影响接口；必须 catch，否则发信失败会成为未处理的 Promise 拒绝并让进程退出）
  try {
    const owner = loadUsers().find((u) => u.cid === item.cid)
    if (owner?.email) {
      sendNotification(owner.email, '你的工单已收到回复', {
        name: owner.username,
        title: '你的工单已收到回复',
        blocks: [
          { label: `工单编号 ${item.no}` },
        { label: `你提交的内容 · ${fmtMailTime(item.createdAt)}`, text: item.content, quote: true },
          { label: `我们的回复 · ${fmtMailTime(item.reply.time)}`, text: item.reply.text, quote: true },
        ],
        footerNote: '你也可以登录网站，在「工单」页查看完整记录。',
      }).catch((e) => console.error('[MAIL] 工单回复通知失败:', e.message))
    }
  } catch (e) {
    console.error('[MAIL] 工单回复通知异常:', e.message)
  }
  writeAudit(actor, '回复工单', `${item.title}（${item.no}）`)
  return json(res, 200, ok('回复已发送', item))
})

// 用户：提交管制员申请
const ATC_APP_FILE = path.join(DATA_DIR, 'atc_applications.json')
function loadAtcApplications() {
  try {
    const list = JSON.parse(fs.readFileSync(ATC_APP_FILE, 'utf8'))
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

/* ---------------- 飞行计划（网页提交 → FSD） ---------------- */
// 网页端填 FPL 转发给连飞服务器；呼号校验/锁定规则在 FSD 侧统一执行
route('POST', '/api/flightplan', async (req, res, body) => {
  const user = authUser(req)
  if (!user) return json(res, 401, { status: 'UNAUTHORIZED', message: '未登录' })
  const b = body || {}
  if (!b.callsign || !b.aircraft || !b.dep || !b.arr) {
    return json(res, 400, { status: 'ILLEGAL_PARAM', message: '呼号、飞机类型、离场机场和到达机场为必填项' })
  }
  const r = await fsdApi('/fp', {
    cid: user.cid,
    callsign: String(b.callsign).toUpperCase().trim(),
    flightType: b.flightType || 'I',
    aircraft: b.aircraft,
    wake: b.wake || '',
    equip: b.equip || '',
    ssr: b.ssr || '',
    dep: b.dep,
    eobt: b.eobt || '',
    cruiseAlt: b.cruiseAlt || '',
    tas: b.tas || '',
    arr: b.arr,
    alternate: b.alternate || '',
    eet: b.eet || '',
    fuel: b.fuel || '',
    route: b.route || '',
    items: b.items || {},
  })
  if (!r) return json(res, 400, { status: 'FSD_OFFLINE', message: '连飞服务器未运行或无响应' })
  if (!r.ok) return json(res, 400, { status: 'REJECTED', message: r.message || '飞行计划被拒绝' })
  writeAudit(user, '提交飞行计划', `[${String(b.callsign).toUpperCase()}] ${b.dep} → ${b.arr}`)
  return json(res, 200, ok('飞行计划已提交，管制端可见', r))
})

/* ---------------- 飞行计划管理（管理后台） ---------------- */
// 列出连飞服务器上保留的全部飞行计划；username 由 CID 映射补齐
route('GET', '/api/admin/flightplans', async (req, res) => {
  const actor = authUser(req)
  if (!requirePerm(ADMIN_PERMS.FSD_PERM_EDIT)(req, res, actor)) return
  const data = await fsdApi('/plans')
  if (!data) return json(res, 200, ok('ok', { plans: [], linked: false }))
  const byCid = new Map(loadUsers().map((u) => [u.cid, u]))
  const plans = (data.plans || []).map((p) => ({ ...p, username: byCid.get(p.cid)?.username || '-' }))
  plans.sort((a, b) => String(a.callsign).localeCompare(String(b.callsign)))
  return json(res, 200, ok('ok', { plans, linked: true }))
})

// 删除飞行计划：移除连飞服务器上保存的计划；在线机组会收到私信通知
// （客户端界面里已加载的计划不会自动消失，需机组自行清除或重新连接）
route('POST', '/api/admin/flightplans/:cs/delete', async (req, res) => {
  const actor = authUser(req)
  if (!requirePerm(ADMIN_PERMS.FSD_PERM_EDIT)(req, res, actor)) return
  const cs = String(req.url.match(/\/api\/admin\/flightplans\/([^/]+)\/delete/)?.[1] || '').toUpperCase()
  if (!cs) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '参数不合法' })
  const r = await fsdApi('/plans/delete', { callsign: cs })
  if (!r || !r.ok) return json(res, 400, { status: 'NOT_FOUND', message: r?.message || '删除失败（连飞服务器无响应）' })
  writeAudit(actor, '删除飞行计划', `[${cs}]`)
  return json(res, 200, ok('飞行计划已删除，在线机组已收到通知', r))
})

route('POST', '/api/atc-application', async (req, res, body) => {
  const user = authUser(req)
  if (!user) return json(res, 401, { status: 'UNAUTHORIZED', message: '未登录' })
  const { reason, experience, guest } = body || {}
  if (!reason || !String(reason).trim() || !experience || !String(experience).trim()) {
    return json(res, 400, { status: 'ILLEGAL_PARAM', message: '请完整填写申请内容（管制经历没有可填"无"）' })
  }
  const list = loadAtcApplications()
  if (list.some((a) => a.cid === user.cid && a.status === 'pending')) {
    return json(res, 400, { status: 'ALREADY_PENDING', message: '你已有一份待审核的申请，请耐心等待' })
  }
  const item = {
    id: crypto.randomUUID(),
    cid: user.cid,
    username: user.username,
    reason: String(reason).slice(0, 2000),
    experience: String(experience).slice(0, 2000),
    guest: !!guest,
    status: 'pending',
    time: Date.now(),
    review: null,
  }
  list.unshift(item)
  fs.writeFileSync(ATC_APP_FILE, JSON.stringify(list, null, 2), 'utf8')
  writeAudit(user, '提交管制申请', `${item.guest ? '（客座管制）' : ''}（CID ${item.cid}）`)
  return json(res, 200, ok('申请已提交，请等待管理员审核', item))
})

// 我的最新申请（进度页）
route('GET', '/api/my/atc-application', async (req, res) => {
  const user = authUser(req)
  if (!user) return json(res, 401, { status: 'UNAUTHORIZED', message: '未登录' })
  const mine = loadAtcApplications().filter((a) => a.cid === user.cid).sort((a, b) => b.time - a.time)
  return json(res, 200, ok('ok', mine[0] || null))
})

// 用户：取消待审核的申请
route('POST', '/api/my/atc-application/cancel', async (req, res) => {
  const user = authUser(req)
  if (!user) return json(res, 401, { status: 'UNAUTHORIZED', message: '未登录' })
  const list = loadAtcApplications()
  const item = list.find((a) => a.cid === user.cid && a.status === 'pending')
  if (!item) return json(res, 400, { status: 'NO_PENDING', message: '没有待审核的申请' })
  item.status = 'cancelled'
  item.review = { by: user.username, time: Date.now(), cancelled: true }
  fs.writeFileSync(ATC_APP_FILE, JSON.stringify(list, null, 2), 'utf8')
  writeAudit(user, '取消管制申请', `CID ${user.cid}`)
  return json(res, 200, ok('申请已取消', true))
})

// 管理：申请列表
route('GET', '/api/admin/atc-applications', async (req, res) => {
  const actor = authUser(req)
  if (!requirePerm(ADMIN_PERMS.ATC_APP_MANAGE)(req, res, actor)) return
  return json(res, 200, ok('ok', loadAtcApplications()))
})

// 管理：审核（同意授予最低管制等级 S1 / 拒绝需理由）
route('POST', '/api/admin/atc-applications/:id/review', async (req, res, body) => {
  const actor = authUser(req)
  if (!requirePerm(ADMIN_PERMS.ATC_APP_MANAGE)(req, res, actor)) return
  const id = req.url.match(/\/api\/admin\/atc-applications\/([^/]+)\/review/)?.[1]
  const list = loadAtcApplications()
  const item = list.find((a) => a.id === id)
  if (!item) return json(res, 404, { status: 'NOT_FOUND', message: '申请不存在' })
  if (item.status !== 'pending') return json(res, 400, { status: 'ALREADY_REVIEWED', message: '该申请已审核过' })
  if (body?.approve) {
    item.status = 'approved'
    item.review = { by: actor.username, time: Date.now(), note: String(body?.note || '').slice(0, 500) }
    const users = loadUsers()
    const target = users.find((u) => u.cid === item.cid)
    if (target && (target.rating || 0) < 2) {
      target.rating = 2
      saveUsers(users)
    }
    writeAudit(actor, '同意管制申请', `${item.username}（CID ${item.cid}）→ 授予 S1`)
  } else {
    const rr = String(body?.rejectReason || '').trim()
    if (!rr) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '拒绝需要填写拒绝理由' })
    item.status = 'rejected'
    item.review = { by: actor.username, time: Date.now(), reason: rr.slice(0, 500) }
    writeAudit(actor, '拒绝管制申请', `${item.username}（CID ${item.cid}）：${rr}`)
  }
  fs.writeFileSync(ATC_APP_FILE, JSON.stringify(list, null, 2), 'utf8')
  return json(res, 200, ok(body?.approve ? '已同意申请' : '已拒绝申请', item))
})

// 管制履历
const RECORDS_FILE = path.join(DATA_DIR, 'records.json')
function loadRecords() {
  try {
    const list = JSON.parse(fs.readFileSync(RECORDS_FILE, 'utf8'))
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}
function saveRecords(list) {
  fs.writeFileSync(RECORDS_FILE, JSON.stringify(list, null, 2), 'utf8')
}

const RECORD_TYPES = ['面试', '模拟机训练', '学习', '模拟机考核']

// 管理：新增履历（记录人=操作者，时间=提交时刻）
route('POST', '/api/admin/records', async (req, res, body) => {
  const actor = authUser(req)
  if (!requirePerm(ADMIN_PERMS.RECORD_MANAGE)(req, res, actor)) return
  const { cid, type, content } = body || {}
  const target = loadUsers().find((u) => u.cid === Number(cid))
  if (!target) return json(res, 404, { status: 'USER_NOT_FOUND', message: '用户不存在' })
  if (!RECORD_TYPES.includes(type)) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '请选择履历类型' })
  if (!content) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '履历内容不能为空' })
  const list = loadRecords()
  const item = {
    id: crypto.randomUUID(),
    cid: target.cid,
    username: target.username,
    type,
    content: String(content).slice(0, 2000),
    recorder: `${actor.username}（${actor.cid}）`,
    time: Date.now(),
  }
  list.unshift(item)
  saveRecords(list)
  writeAudit(actor, '新增履历', `${target.username}（CID ${target.cid}）[${type}] ${item.content.slice(0, 30)}`)
  return json(res, 200, ok('履历已记录', item))
})

// 管理：查询指定用户的履历
route('GET', '/api/admin/records', async (req, res) => {
  const actor = authUser(req)
  if (!requirePerm(ADMIN_PERMS.RECORD_MANAGE)(req, res, actor)) return
  const q = new URL(req.url, 'http://x').searchParams
  const cid = Number(q.get('cid'))
  const all = loadRecords()
  return json(res, 200, ok('ok', cid ? all.filter((r) => r.cid === cid) : all))
})

// 用户：我的履历
route('GET', '/api/my/records', async (req, res) => {
  const user = authUser(req)
  if (!user) return json(res, 401, { status: 'UNAUTHORIZED', message: '未登录' })
  return json(res, 200, ok('ok', loadRecords().filter((r) => r.cid === user.cid)))
})

/* ---------------- 活动数据（状态 + 席位） ---------------- */
const ACT_FILE = path.join(DATA_DIR, 'activities.json')

function loadActivities() {
  try {
    const list = JSON.parse(fs.readFileSync(ACT_FILE, 'utf8'))
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}
function saveActivities(list) {
  fs.writeFileSync(ACT_FILE, JSON.stringify(list, null, 2), 'utf8')
}

route('GET', '/api/activities', async (req, res) => {
  return json(res, 200, ok('ok', loadActivities()))
})

/* 海报存储：data/posters/<id>.<ext>，返回同源路径（不存 base64 到 json） */
const POSTER_DIR = path.join(DATA_DIR, 'posters')
if (!fs.existsSync(POSTER_DIR)) fs.mkdirSync(POSTER_DIR, { recursive: true })

function savePoster(id, dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') return ''
  const m = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/)
  if (!m) return ''
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1]
  const buf = Buffer.from(m[2], 'base64')
  if (buf.length > 5 * 1024 * 1024) return '' // 5MB 上限
  const name = `${id}.${ext}`
  fs.writeFileSync(path.join(POSTER_DIR, name), buf)
  // 带版本号：同类型封面被替换后文件名不变，不加版本浏览器会继续用 24 小时缓存里的旧图
  return `/api/posters/${name}?v=${Date.now()}`
}

route('GET', '/api/posters/:name', async (req, res) => {
  const name = req.url.match(/\/api\/posters\/([\w.-]+)/)?.[1]
  if (!name) return json(res, 404, { status: 'NOT_FOUND', message: '海报不存在' })
  const fp = path.join(POSTER_DIR, name)
  if (!fs.existsSync(fp)) return json(res, 404, { status: 'NOT_FOUND', message: '海报不存在' })
  const ext = path.extname(fp).slice(1).toLowerCase()
  const type = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg'
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=86400', 'Access-Control-Allow-Origin': '*' })
  return res.end(fs.readFileSync(fp))
})

// 活动管理：发布活动（含状态与席位信息）
route('POST', '/api/admin/activities', async (req, res, body) => {
  const actor = authUser(req)
  if (!requirePerm(ADMIN_PERMS.ACTIVITY_MANAGE)(req, res, actor)) return
  const { date, time, title, route: routeText, dep, arr, distance, notams, poster } = body || {}
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !time || !title) {
    return json(res, 400, { status: 'ILLEGAL_PARAM', message: '参数不合法（需要日期/时间/标题）' })
  }
  const list = loadActivities()
  const newId = crypto.randomUUID()
  const nextSeq = list.reduce((m2, a) => Math.max(m2, Number(a.seq) || 0), 0) + 1
  const item = {
    id: newId, seq: nextSeq, date, time, title: String(title),
    route: String(routeText || ''),
    dep: String(dep || ''), arr: String(arr || ''),
    distance: String(distance || ''), notams: String(notams || ''),
    poster: String(poster || ''),
    publisher: actor.username,
    publisherCid: actor.cid,
    // 新建时表单里选的状态同样生效（非法值回落到"报名中"）
    status: ['报名中', '活动中', '已结束'].includes(body?.status) ? body.status : '报名中',
    seats: Array.isArray(body?.seats) ? body.seats.map((x) => ({
      callsign: String(x?.callsign || '').toUpperCase().slice(0, 20),
      freq: String(x?.freq || '').slice(0, 10),
      minRating: Number(x?.minRating) || 1,
      programTower: !!x?.programTower,
    })) : [],
    pilots: [], atcs: [],
  }
  if (body?.posterData) item.poster = savePoster(newId, String(body.posterData))
  list.unshift(item)
  saveActivities(list)
  writeAudit(actor, '发布活动', `${date} ${time} ${title}`)
  return json(res, 200, ok('活动已发布', item))
})

// 活动管理：编辑活动（含状态：报名中 / 已开始 / 已结束）
route('PATCH', '/api/admin/activities/:id', async (req, res, body) => {
  const actor = authUser(req)
  if (!requirePerm(ADMIN_PERMS.ACTIVITY_MANAGE)(req, res, actor)) return
  const id = req.url.match(/\/api\/admin\/activities\/([^/]+)$/)?.[1]
  const list = loadActivities()
  const item = list.find((a) => a.id === id)
  if (!item) return json(res, 404, { status: 'NOT_FOUND', message: '活动不存在' })
  const b = body || {}
  for (const k of ['date', 'time', 'title', 'dep', 'arr', 'distance', 'notams', 'poster']) {
    if (b[k] !== undefined) item[k] = String(b[k])
  }
  if (b.route !== undefined) item.route = String(b.route)
  if (b.posterData) item.poster = savePoster(item.id, String(b.posterData))
  if (['报名中', '活动中', '已结束'].includes(b.status)) item.status = b.status
  const hadSeats = Array.isArray(item.seats) && item.seats.length > 0
  if (Array.isArray(b.seats)) {
    item.seats = b.seats.map((x) => ({
      callsign: String(x?.callsign || '').toUpperCase().slice(0, 20),
      freq: String(x?.freq || '').slice(0, 10),
      minRating: Number(x?.minRating) || 1,
      programTower: !!x?.programTower,
    }))
    // 原本就按席位报名的活动：席位被改名/删除后，对不上的管制报名已无处可去
    // （本人也找不到取消按钮），一并移除；首次定义席位的活动不动已有的自由报名
    if (hadSeats) {
      const seatNames = new Set(item.seats.map((s) => s.callsign))
      item.atcs = (Array.isArray(item.atcs) ? item.atcs : []).filter((a) => seatNames.has(a.callsign))
    }
  }
  saveActivities(list)
  writeAudit(actor, '修改活动', `${item.title}（${item.status}）`)
  return json(res, 200, ok('活动已更新', item))
})

// 活动报名：飞行员（航班号+机型）/ 管制员（呼号+席位）
route('POST', '/api/activities/:id/signup', async (req, res, body) => {
  const user = authUser(req)
  if (!user) return json(res, 401, { status: 'UNAUTHORIZED', message: '未登录' })
  const id = req.url.match(/\/api\/activities\/([^/]+)\/signup/)?.[1]
  const role = body?.role === 'atc' ? 'atc' : 'pilot'
  const list = loadActivities()
  const item = list.find((a) => a.id === id)
  if (!item) return json(res, 404, { status: 'NOT_FOUND', message: '活动不存在' })
  // 已结束的活动不再接受报名（前端已禁用按钮，这里做服务端兜底）
  if (item.status === '已结束') return json(res, 400, { status: 'ACTIVITY_ENDED', message: '活动已结束，无法报名' })
  const callsign = String(body?.callsign || '').toUpperCase().trim()
  if (!callsign) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '请填写呼号' })
  const extra = String(body?.aircraft || body?.position || '').toUpperCase().trim()
  if (!extra) return json(res, 400, { status: 'ILLEGAL_PARAM', message: role === 'pilot' ? '请填写机型代码' : '请填写席位' })
  const key = role === 'pilot' ? 'pilots' : 'atcs'
  const otherKey = role === 'pilot' ? 'atcs' : 'pilots'
  if (!Array.isArray(item[key])) item[key] = []
  const bucket = item[key]
  if (bucket.some((x) => x.cid === user.cid)) return json(res, 400, { status: 'ALREADY_SIGNED', message: '你已报名该角色' })
  // 同一活动里机组与管制互斥
  if ((item[otherKey] || []).some((x) => x.cid === user.cid)) {
    return json(res, 400, {
      status: 'ROLE_CONFLICT',
      message: role === 'pilot' ? '你已报名管制席位，不能同时报机组' : '你已报名机组，不能同时报管制席位',
    })
  }
  if (bucket.some((x) => x.callsign === callsign)) return json(res, 400, { status: 'CALLSIGN_TAKEN', message: '该呼号已被他人报名' })
  // 预设了席位的活动：席位最低管制等级在服务端同样校验（不能只靠前端禁用按钮）
  if (role === 'atc') {
    const seat = (item.seats || []).find((s) => String(s.callsign).toUpperCase() === callsign)
    if (seat && (user.rating || 1) < (Number(seat.minRating) || 1)) {
      const need = RATINGS.find((r) => r.id === (Number(seat.minRating) || 1))?.short || seat.minRating
      return json(res, 400, { status: 'RATING_TOO_LOW', message: `你的管制等级不满足该席位要求（最低 ${need}）` })
    }
  }
  bucket.push({ cid: user.cid, username: user.username, callsign, aircraft: role === 'pilot' ? extra : '', position: role === 'atc' ? extra : '', time: Date.now() })
  saveActivities(list)
  writeAudit(user, '活动报名', item.title + '（' + callsign + ' ' + extra + '）')
  return json(res, 200, ok('报名成功', item))
})

// 活动报名：取消（再次点击报名按钮）
route('POST', '/api/activities/:id/signup/cancel', async (req, res, body) => {
  const user = authUser(req)
  if (!user) return json(res, 401, { status: 'UNAUTHORIZED', message: '未登录' })
  const id = req.url.match(/\/api\/activities\/([^/]+)\/signup\/cancel/)?.[1]
  const role = body?.role === 'atc' ? 'atc' : 'pilot'
  const list = loadActivities()
  const item = list.find((a) => a.id === id)
  if (!item) return json(res, 404, { status: 'NOT_FOUND', message: '活动不存在' })
  const key = role === 'pilot' ? 'pilots' : 'atcs'
  const bucket = Array.isArray(item[key]) ? item[key] : []
  const callsign = String(body?.callsign || '').toUpperCase().trim()
  const idx = bucket.findIndex((x) => (callsign ? x.callsign === callsign : x.cid === user.cid))
  if (idx === -1) return json(res, 400, { status: 'NOT_SIGNED', message: '你还没有报名' })
  if (callsign && bucket[idx].cid !== user.cid) {
    return json(res, 403, { status: 'FORBIDDEN', message: '不能取消他人的报名' })
  }
  const removed = bucket.splice(idx, 1)[0]
  saveActivities(list)
  writeAudit(user, '取消活动报名', `${item.title}（${removed.callsign}）`)
  return json(res, 200, ok('已取消报名', item))
})

// 活动管理：删除活动
route('DELETE', '/api/admin/activities/:id', async (req, res) => {
  const actor = authUser(req)
  if (!requirePerm(ADMIN_PERMS.ACTIVITY_MANAGE)(req, res, actor)) return
  const id = req.url.match(/\/api\/admin\/activities\/([^/]+)/)?.[1]
  const list = loadActivities()
  const idx = list.findIndex((a) => a.id === id)
  if (idx === -1) return json(res, 404, { status: 'NOT_FOUND', message: '活动不存在' })
  const removed = list.splice(idx, 1)[0]
  saveActivities(list)
  writeAudit(actor, '删除活动', `${removed.date} ${removed.time} ${removed.title}`)
  return json(res, 200, ok('活动已删除', true))
})

/* ---------------- 用户资料：头像 / QQ / 资料修改 / 邮箱变更 ---------------- */
const AVATAR_DIR = path.join(DATA_DIR, 'avatars')
if (!fs.existsSync(AVATAR_DIR)) fs.mkdirSync(AVATAR_DIR, { recursive: true })

// 头像：qq 类型重定向到 QQ 头像；custom 返回上传的图片；letter 由前端自绘（后端 404）
route('GET', '/api/avatars/:cid', async (req, res) => {
  const cid = Number(req.url.match(/\/api\/avatars\/(\d+)/)?.[1])
  const user = loadUsers().find((u) => u.cid === cid)
  if (!user) return json(res, 404, { status: 'NOT_FOUND', message: '用户不存在' })
  if (user.avatarType === 'qq' && user.qq) {
    // 直接 302 到 QQ 头像，<img src> 能当普通图片用
    res.writeHead(302, { Location: `https://q1.qlogo.cn/g?b=qq&nk=${user.qq}&s=100` })
    return res.end()
  }
  const custom = path.join(AVATAR_DIR, `${cid}.png`)
  if (user.avatarType === 'custom' && fs.existsSync(custom)) {
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-cache' })
    return fs.createReadStream(custom).pipe(res)
  }
  return json(res, 404, { status: 'NO_AVATAR', message: '使用首字母头像' })
})

// 修改个人资料（只更新提交了的字段；QQ 与上传头像互斥）
route('POST', '/api/users/profile', async (req, res, body) => {
  const user = authUser(req)
  if (!user) return json(res, 401, { status: 'UNAUTHORIZED', message: '未登录' })
  const users = loadUsers()
  const target = users.find((u) => u.cid === user.cid)
  if (!target) return json(res, 401, { status: 'UNAUTHORIZED', message: '账号不存在' })

  const changes = []
  if (body?.username !== undefined && body.username !== target.username) {
    const name = String(body.username).trim()
    if (!name) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '用户名不能为空' })
    if (name.length > 20) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '用户名最多 20 个字符' })
    if (users.some((u) => u.cid !== target.cid && u.username.toLowerCase() === name.toLowerCase())) {
      return json(res, 400, { status: 'USERNAME_TAKEN', message: '该用户名已被使用' })
    }
    target.username = name
    changes.push('用户名')
  }
  // 强制互斥：上传头像与填写 QQ 不能同时提交
  const hasAvatar = body?.avatar !== undefined && body.avatar !== null && body.avatar !== ''
  const hasQQ = body?.qq !== undefined && body.qq !== '' && body.qq !== null
  if (hasAvatar && hasQQ) {
    return json(res, 400, { status: 'ILLEGAL_PARAM', message: '上传头像与 QQ 头像二选一，不能同时设置' })
  }
  const avatarBefore = { qq: target.qq || 0, avatarType: target.avatarType || 'letter' }
  if (body?.qq !== undefined) {
    const qqEmpty = body.qq === '' || body.qq === null
    const qq = Number(body.qq)
    if (!qqEmpty && (!Number.isInteger(qq) || qq <= 0 || String(body.qq).trim().length > 12)) {
      return json(res, 400, { status: 'ILLEGAL_PARAM', message: 'QQ 号不合法' })
    }
    if (body.qqType === 'qq' && qq) {
      target.qq = qq
      target.avatarType = 'qq'
    } else if (body.qqType === 'letter' || (body.qqType === 'qq' && !qq)) {
      // 移除头像（含已上传的自定义头像）：恢复默认字母头像，同时解除 QQ 头像
      target.avatarType = 'letter'
      target.qq = 0
      try { fs.unlinkSync(path.join(AVATAR_DIR, `${target.cid}.png`)) } catch { /* 没有上传过头像 */ }
    } else {
      target.qq = qqEmpty ? target.qq || 0 : qq
    }
  }
  if (avatarBefore.qq !== (target.qq || 0) || avatarBefore.avatarType !== (target.avatarType || 'letter')) {
    changes.push(target.avatarType === 'qq' ? 'QQ 头像' : target.avatarType === 'letter' ? '移除头像' : 'QQ 号')
  }
  if (body?.avatar !== undefined && body.avatar !== null && body.avatar !== '') {
    // base64 PNG/JPG/WEBP；设置上传头像即清除 QQ 头像方式
    if (!/^data:image\/(png|jpeg|webp);base64,/.test(String(body.avatar))) {
      return json(res, 400, { status: 'ILLEGAL_PARAM', message: '头像格式不支持' })
    }
    const avatarBuf = Buffer.from(String(body.avatar).split(',')[1] || '', 'base64')
    if (!avatarBuf.length) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '头像数据不完整' })
    // 按解码后的图片大小判断（base64 文本比图片本身大约 1/3，不能直接比文本长度）
    if (avatarBuf.length > 2 * 1024 * 1024) {
      return json(res, 400, { status: 'TOO_LARGE', message: '头像图片过大（限 2MB）' })
    }
    fs.writeFileSync(path.join(AVATAR_DIR, `${target.cid}.png`), avatarBuf)
    target.avatarType = 'custom'
    target.avatarUpdatedAt = Date.now()
    changes.push('头像')
  }
  saveUsers(users)
  if (changes.length) writeAudit(user, '修改资料', changes.join('、'))
  return json(res, 200, ok(changes.length ? '资料已更新' : '没有变更', publicUser(target)))
})

// 邮箱变更第一步：向新邮箱发送确认链接（10 分钟有效；确认前邮箱保持旧值）
route('POST', '/api/users/email/request', async (req, res, body) => {
  const user = authUser(req)
  if (!user) return json(res, 401, { status: 'UNAUTHORIZED', message: '未登录' })
  const { new_email } = body || {}
  if (!isEmail(new_email)) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '新邮箱不合法' })
  if (String(new_email).length > 120) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '邮箱地址过长' })
  if (new_email.toLowerCase() === user.email.toLowerCase()) {
    return json(res, 400, { status: 'SAME_EMAIL', message: '新邮箱与当前邮箱相同' })
  }
  if (loadUsers().some((u) => u.email.toLowerCase() === new_email.toLowerCase() && u.cid !== user.cid)) {
    return json(res, 400, { status: 'EMAIL_TAKEN', message: '该邮箱已被其他账号使用' })
  }
  const issued = issueCode(new_email, user.cid, 'email')
  if (!issued.ok) return json(res, 400, { status: 'EMAIL_SEND_INTERVAL', message: issued.message })
  const token = signLinkToken({ uid: String(user.cid), email: new_email.toLowerCase(), purpose: 'email' }, '5m')
  const link = `${config.siteUrl}/email-verify?token=${token}`
  try {
    await sendMail(new_email, 'Flycleard·FCE 邮箱变更确认', `Flycleard·FCE模拟飞行平台

你正在将账号（CID ${user.cid}）的邮箱变更为 ${new_email}。

请点击以下链接确认变更（5 分钟内有效，超时链接失效、邮箱保持原样）：
${link}

如果这不是你本人的操作，请忽略本邮件。

—— Flycleard·FCE模拟飞行平台（系统邮件，请勿直接回复）`)
  } catch (err) {
    console.error('[SMTP] 发送失败:', err.message)
    refundCode(new_email, 'email')
    return json(res, 502, { status: 'SEND_EMAIL_FAIL', message: '邮件发送失败，请稍后重试' })
  }
  return json(res, 200, ok('确认邮件已发送', { email: new_email }))
})

// 邮箱变更第二步：点击链接后网页确认 → 正式变更邮箱
route('POST', '/api/users/email/confirm', async (req, res, body) => {
  const { token } = body || {}
  const check = verifyLinkToken(token, 'email')
  if (!check.ok) return json(res, 400, { status: 'LINK_INVALID', message: check.message })
  const users = loadUsers()
  const user = users.find((u) => u.cid === Number(check.payload.uid))
  if (!user) return json(res, 400, { status: 'USER_NOT_FOUND', message: '账号不存在' })
  const newEmail = String(check.payload.email)
  if (users.some((u) => u.cid !== user.cid && u.email.toLowerCase() === newEmail.toLowerCase())) {
    return json(res, 400, { status: 'EMAIL_TAKEN', message: '该邮箱已被其他账号使用' })
  }
  user.email = newEmail.toLowerCase()
  saveUsers(users)
  if (check.payload.n) consumedNonces.add(check.payload.n)
  writeAudit(user, '变更邮箱', `新邮箱：${user.email}`)
  return json(res, 200, ok('邮箱变更成功', publicUser(user)))
})

// 登录状态下修改密码（需提供旧密码）
route('POST', '/api/users/password_change', async (req, res, body) => {
  const user = authUser(req)
  if (!user) return json(res, 401, { status: 'UNAUTHORIZED', message: '未登录' })
  const { old_password, new_password } = body || {}
  if (!old_password || !new_password) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '参数不合法' })
  if (String(new_password).length < 8) return json(res, 400, { status: 'WEAK_PASSWORD', message: '新密码至少 8 位' })
  if (Buffer.byteLength(String(new_password), 'utf8') > 72) {
    return json(res, 400, { status: 'ILLEGAL_PARAM', message: '新密码过长（最多 72 字节）' })
  }
  if (!bcrypt.compareSync(String(old_password), user.passwordHash)) {
    return json(res, 400, { status: 'WRONG_PASSWORD', message: '旧密码错误' })
  }
  const users = loadUsers()
  const target = users.find((u) => u.cid === user.cid)
  if (!target) return json(res, 401, { status: 'UNAUTHORIZED', message: '账号不存在' })
  target.passwordHash = bcrypt.hashSync(String(new_password), 10)
  target.pwdChangedAt = Date.now() // 改密后，其它设备上的登录态全部作废
  saveUsers(users)
  writeAudit(target, '修改密码', '用户自主修改')
  // 当前设备换发新登录态，不用重新登录
  const token = jwt.sign({ cid: target.cid }, config.jwtSecret, { expiresIn: '7d' })
  return json(res, 200, ok('密码已修改', { token }))
})

/* ---------------- 管理后台接口（全部服务端强校验权限） ---------------- */

// 用户列表（分页 + 搜索：用户名/CID/邮箱）
route('GET', '/api/admin/users', async (req, res) => {
  const user = authUser(req)
  if (!requirePerm(ADMIN_PERMS.USER_VIEW)(req, res, user)) return
  const q = new URL(req.url, 'http://x').searchParams
  const page = Math.max(1, Number(q.get('page')) || 1)
  const size = Math.min(100, Math.max(1, Number(q.get('size')) || 10))
  const kw = (q.get('q') || '').trim().toLowerCase()

  let list = loadUsers()
  if (kw) {
    list = list.filter(
      (u) =>
        String(u.cid).includes(kw) ||
        u.username.toLowerCase().includes(kw) ||
        u.email.toLowerCase().includes(kw),
    )
  }
  list.sort((a, b) => a.cid - b.cid)
  const total = list.length
  const slice = list.slice((page - 1) * size, page * size).map((u) => ({ ...publicUser(u), adminPerms: u.adminPerms || 0 }))
  return json(res, 200, ok('ok', { list: slice, total, page, size }))
})

// 修改用户管理面板权限（位掩码整体写入）
route('PATCH', '/api/admin/users/:cid/adminperms', async (req, res, body) => {
  const actor = authUser(req)
  if (!requirePerm(ADMIN_PERMS.USER_PERM_EDIT)(req, res, actor)) return
  const cid = Number(req.url.match(/\/api\/admin\/users\/(\d+)\/adminperms/)?.[1])
  const perms = Number(body?.perms)
  if (!Number.isInteger(cid) || !Number.isInteger(perms) || perms < 0 || perms > 32767) {
    return json(res, 400, { status: 'ILLEGAL_PARAM', message: '参数不合法' })
  }
  const users = loadUsers()
  const target = users.find((u) => u.cid === cid)
  if (!target) return json(res, 404, { status: 'USER_NOT_FOUND', message: '用户不存在' })
  if (target.cid === actor.cid) {
    return json(res, 400, { status: 'ILLEGAL_STATE', message: '不能修改自己的权限' })
  }
  const oldPerms = target.adminPerms || 0
  target.adminPerms = perms
  saveUsers(users)
  const names = Object.entries(ADMIN_PERMS).filter(([, bit]) => (perms & bit) === bit).map(([k]) => k).join(',')
  writeAudit(actor, '修改管理权限', `${target.username}（CID ${target.cid}）：${oldPerms} → ${perms} [${names}]`)
  return json(res, 200, ok('管理权限已修改', { cid: target.cid, adminPerms: perms }))
})

// 修改用户飞控标志位（solo / UM / 程序塔）
route('PATCH', '/api/admin/users/:cid/flags', async (req, res, body) => {
  const actor = authUser(req)
  if (!requirePerm(ADMIN_PERMS.FSD_PERM_EDIT)(req, res, actor)) return
  const cid = Number(req.url.match(/\/api\/admin\/users\/(\d+)\/flags/)?.[1])
  if (!Number.isInteger(cid)) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '参数不合法' })
  const users = loadUsers()
  const target = users.find((u) => u.cid === cid)
  if (!target) return json(res, 404, { status: 'USER_NOT_FOUND', message: '用户不存在' })
  if (target.cid === actor.cid) {
    return json(res, 400, { status: 'ILLEGAL_STATE', message: '不能修改自己的权限' })
  }
  const reqOld = { solo: !!target.solo, um: !!target.um, programTower: !!target.programTower, tier2: !!target.tier2 }
  for (const k of ['solo', 'um', 'programTower', 'tier2']) {
    if (body?.[k] !== undefined) target[k] = !!body[k]
  }
  saveUsers(users)
  // 标志位变化也通知本人
  try {
    const changes = []
    for (const [k, label] of [['solo', 'solo（单席位）'], ['um', 'UM（联合管制）'], ['programTower', '程序塔'], ['tier2', 'Tier2（T2 非雷达管制）']]) {
      if (reqOld && reqOld[k] !== !!target[k]) changes.push(`${label}：${reqOld[k] ? '开' : '关'} → ${target[k] ? '开' : '关'}`)
    }
    if (changes.length && target.email) {
      sendNotification(target.email, '你的飞控标志已更新', {
        name: target.username,
        title: '你的飞控标志已更新',
        blocks: [
          { label: '变更内容', text: changes.join('\n') },
          { label: '操作人', text: `${actor.username}（CID ${actor.cid}）` },
          { label: '变更时间', text: fmtMailTime(Date.now()) },
        ],
        footerNote: '如需确认当前权限，可登录网站后在「个人中心」查看。',
      }).catch((e) => console.error('[MAIL] 标志变更通知失败:', e.message))
    }
  } catch (e) {
    console.error('[MAIL] 标志变更通知异常:', e.message)
  }
  writeAudit(actor, '修改飞控标志', `${target.username}（CID ${target.cid}）：solo=${!!target.solo} um=${!!target.um} 程序塔=${!!target.programTower} tier2=${!!target.tier2}`)
  return json(res, 200, ok('飞控标志已更新', { cid, solo: !!target.solo, um: !!target.um, programTower: !!target.programTower, tier2: !!target.tier2 }))
})

// 修改管制等级（权限管理）
route('PATCH', '/api/admin/users/:cid/rating', async (req, res, body) => {
  const actor = authUser(req)
  if (!requirePerm(ADMIN_PERMS.FSD_PERM_EDIT)(req, res, actor)) return
  const cid = Number(req.url.match(/\/api\/admin\/users\/(\d+)\/rating/)?.[1])
  const rating = Number(body?.rating)
  if (!Number.isInteger(cid) || !RATINGS.some((r) => r.id === rating)) {
    return json(res, 400, { status: 'ILLEGAL_PARAM', message: '参数不合法' })
  }
  const users = loadUsers()
  const target = users.find((u) => u.cid === cid)
  if (!target) return json(res, 404, { status: 'USER_NOT_FOUND', message: '用户不存在' })
  if (target.cid === actor.cid) {
    return json(res, 400, { status: 'ILLEGAL_STATE', message: '不能修改自己的权限' })
  }
  const oldRating = Number(target.rating ?? 1) // 数字等级，用于比较升降
  const old = RATINGS.find((r) => r.id === oldRating)?.short || oldRating
  target.rating = rating
  saveUsers(users)
  // 等级变化邮件通知本人
  try {
    if (oldRating !== rating && target.email) {
      const oldShort = RATINGS.find((r) => r.id === oldRating)?.short || oldRating
      const oldText = oldShort + '-' + (RATINGS.find((r) => r.id === oldRating)?.long || '')
      const newText = (RATINGS.find((r) => r.id === rating)?.short || rating) + '-' + (RATINGS.find((r) => r.id === rating)?.long || '')
      const up = rating > oldRating
      sendNotification(target.email, '你的飞控权限已更新', {
        name: target.username,
        title: up ? '你的飞控权限已升级' : '你的飞控权限已调整',
        blocks: [
          { label: '修改前', text: oldText, quote: true },
          { label: '修改后', text: newText, quote: true },
          { label: '操作人', text: `${actor.username}（CID ${actor.cid}）` },
          { label: '变更时间', text: fmtMailTime(Date.now()) },
        ],
        footerNote: '权限已实时生效，重新连接连飞服务器即可使用新的席位权限。',
      }).catch((e) => console.error('[MAIL] 权限变更通知失败:', e.message))
    }
  } catch (e) {
    console.error('[MAIL] 权限变更通知异常:', e.message)
  }
  writeAudit(actor, '修改管制等级', `${target.username}（CID ${target.cid}）：${old} → ${RATINGS.find((r) => r.id === rating).short}`)
  return json(res, 200, ok('修改成功', publicUser(target)))
})

// 在线客户端（实时数据来自 Go FSD；linked 标记链路是否已接入）
route('GET', '/api/admin/online', async (req, res) => {
  const actor = authUser(req)
  if (!requirePerm(ADMIN_PERMS.ONLINE_VIEW)(req, res, actor)) return
  const online = await fsdApi('/online')
  if (online) return json(res, 200, ok('ok', { ...online, linked: true }))
  return json(res, 200, ok('ok', {
    pilots: [],
    atc: [],
    updatedAt: new Date().toISOString(),
    linked: false, // false = 连飞服务器未启动
  }))
})

// 给在线客户端发消息（经 FSD 转发，客户端显示为 (CID) 私信）
// 连飞服务器对不在线的呼号也会返回 ok，所以发送前先核对在线列表，避免"假成功"
async function findOnlineClient(callsign) {
  const online = await fsdApi('/online')
  if (!online) return { offline: true }
  const hit = [...(online.pilots || []), ...(online.atc || [])].find((c) => String(c.callsign).toUpperCase() === String(callsign).toUpperCase())
  return { client: hit || null }
}

route('POST', '/api/admin/clients/:callsign/message', async (req, res, body) => {
  const actor = authUser(req)
  if (!requirePerm(ADMIN_PERMS.ONLINE_MSG)(req, res, actor)) return
  let callsign = ''
  try { callsign = decodeURIComponent(req.url.match(/\/api\/admin\/clients\/([^/]+)\/message/)?.[1] || '') } catch { callsign = '' }
  // 消息会拼进 FSD 协议行，换行必须去掉
  const text = String(body?.text || '').replace(/[\r\n]+/g, ' ').trim()
  if (!callsign) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '参数不合法' })
  if (!text) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '消息内容不能为空' })
  if (text.length > 500) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '消息过长（最多 500 字）' })
  const { offline, client } = await findOnlineClient(callsign)
  if (offline) return json(res, 502, { status: 'INTERNAL_ERROR', message: '连飞服务器未启动，消息未送达', data: null })
  if (!client) return json(res, 404, { status: 'NOT_FOUND', message: `客户端 ${callsign} 不在线或已断开，消息未送达`, data: null })
  const r = await fsdApi('/message', { target: client.callsign, from: actor.cid, text })
  if (!r) return json(res, 502, { status: 'INTERNAL_ERROR', message: '连飞服务器未启动，消息未送达', data: null })
  writeAudit(actor, '发送消息', `目标 ${client.callsign}：${text.slice(0, 100)}`)
  return json(res, 200, { status: 'SUCCESS', message: '消息已发送', data: null })
})

// 踢出在线客户端（经 FSD 下发 $!! 指令断开连接）
route('POST', '/api/admin/clients/:callsign/kill', async (req, res, body) => {
  const actor = authUser(req)
  if (!requirePerm(ADMIN_PERMS.ONLINE_KILL)(req, res, actor)) return
  let callsign = ''
  try { callsign = decodeURIComponent(req.url.match(/\/api\/admin\/clients\/([^/]+)\/kill/)?.[1] || '') } catch { callsign = '' }
  if (!callsign) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '参数不合法' })
  const reason = String(body?.reason || '管理员踢出').replace(/[\r\n]+/g, ' ').trim().slice(0, 200) || '管理员踢出'
  const { offline, client } = await findOnlineClient(callsign)
  if (offline) return json(res, 502, { status: 'INTERNAL_ERROR', message: '连飞服务器未启动，踢出未执行', data: null })
  if (!client) return json(res, 404, { status: 'NOT_FOUND', message: `客户端 ${callsign} 不在线或已断开，无需踢出`, data: null })
  const r = await fsdApi('/kill', { callsign: client.callsign, reason })
  if (!r) return json(res, 502, { status: 'INTERNAL_ERROR', message: '连飞服务器未启动，踢出未执行', data: null })
  writeAudit(actor, '踢出客户端', `目标 ${client.callsign}（原因：${reason}）`)
  return json(res, 200, { status: 'SUCCESS', message: '踢出指令已下发', data: null })
})

// 审计日志
route('GET', '/api/admin/audit', async (req, res) => {
  const actor = authUser(req)
  if (!requirePerm(ADMIN_PERMS.AUDIT_VIEW)(req, res, actor)) return
  return json(res, 200, ok('ok', loadAudit()))
})

// 当前用户的管理权限（前端据此显示管理后台入口）
route('GET', '/api/me', async (req, res) => {
  const user = authUser(req)
  if (!user) return json(res, 401, { status: 'INVALID_TOKEN', message: '登录状态无效' })
  const data = publicUser(user)
  data.adminPerms = user.adminPerms || 0
  return json(res, 200, { status: 'SUCCESS', message: 'ok', data })
})

// aviationweather.gov 代理（前端直连可能跨域/不稳，由后端转发并做 60s 缓存）
const wxCache = new Map() // key: `${type}:${ids}` → { at, body }
const WX_CACHE_TTL = 60 * 1000

async function proxyWeather(req, res, type) {
  const ids = (new URL(req.url, `http://x`).searchParams.get('ids') || '').toUpperCase().replace(/[^A-Z0-9,]/g, '')
  console.log(`[WX] 请求进入: ${type} ids=${ids}`)
  if (!ids) return json(res, 400, { status: 'ILLEGAL_PARAM', message: '缺少机场代码' })
  const key = `${type}:${ids}`
  const cached = wxCache.get(key)
  if (cached && Date.now() - cached.at < WX_CACHE_TTL) {
    return json(res, 200, ok('ok', cached.body))
  }
  try {
    // 10 秒超时：上游（境外站点）网络不佳时快速失败，避免前端无限等待
    const upstream = await fetch(`https://aviationweather.gov/api/data/${type}?ids=${ids}&format=json`, {
      signal: AbortSignal.timeout(10000),
    })
    if (!upstream.ok) {
      return json(res, 502, { status: 'UPSTREAM_FAIL', message: `上游服务返回 ${upstream.status}` })
    }
    const body = await upstream.json()
    wxCache.set(key, { at: Date.now(), body })
    return json(res, 200, ok('ok', body))
  } catch (err) {
    return json(res, 502, { status: 'UPSTREAM_FAIL', message: `上游服务不可达：${err.message}` })
  }
}

route('GET', '/api/weather/metar', async (req, res) => proxyWeather(req, res, 'metar'))
route('GET', '/api/weather/taf', async (req, res) => proxyWeather(req, res, 'taf'))

/* ---------------- HTTP 服务 ---------------- */
// 请求入口整体兜底：任何一处抛错都只影响这一个请求，绝不能让进程退出
// （畸形 URL、超大请求体等此前落在 try 之外，一个请求就能打挂整个后端）
const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      })
      return res.end()
    }

    let pathName
    try {
      pathName = new URL(req.url, `http://${req.headers.host || 'localhost'}`).pathname
    } catch {
      return json(res, 400, { status: 'ILLEGAL_PARAM', message: '请求地址不合法' })
    }
    const reqSegs = pathName.split('/')
    const match = routes.find((r) => {
      if (r.method !== req.method) return false
      const segs = r.path.split('/')
      if (segs.length !== reqSegs.length) return false
      return segs.every((s, i) => s.startsWith(':') || s === reqSegs[i])
    })
    if (!match) {
      return json(res, 404, { status: 'NOT_FOUND', message: '接口不存在' })
    }

    let body = {}
    if (req.method === 'POST' || req.method === 'PATCH' || req.method === 'PUT') {
      try {
        body = await readBody(req)
      } catch (err) {
        // 不是超限而是连接出错（对方中途断开等）：连接已不可用，没什么可回的
        if (err?.code !== 'BODY_TOO_LARGE') return
        // 超限：照常回 413 并关闭这条连接；回应发出后再等一小会儿让客户端读到，之后无论对方发没发完都断开，
        // 避免对方无限发送占着连接
        res.setHeader('Connection', 'close')
        json(res, 413, { status: 'BODY_TOO_LARGE', message: '请求体过大' })
        setTimeout(() => req.destroy(), 2000).unref()
        return
      }
      if (body === null) return json(res, 400, { status: 'PARSE_PARAM', message: '请求体不是合法 JSON' })
    }

    await match.handler(req, res, body)
  } catch (err) {
    console.error('[ERROR]', req.url, err)
    if (res.headersSent) {
      try { res.end() } catch { /* 连接已断开 */ }
      return
    }
    return json(res, 500, { status: 'INTERNAL_ERROR', message: '服务器内部错误' })
  }
})

// 兜底：未处理的 Promise 拒绝只记日志，不让整个后端进程退出
process.on('unhandledRejection', (err) => {
  console.error('[UNHANDLED_REJECTION]', err)
})

server.listen(config.port, () => {
  console.log(`[Flycleard pilot backend] listening on http://localhost:${config.port}`)
  console.log(`[SMTP] ${config.smtp.host}:${config.smtp.port} as ${config.smtp.user}`)
  console.log(`[邮件链接指向] ${config.siteUrl}`)
  if (config.devExposeCode) console.log('[!] devExposeCode=true：接口响应附带邮件链接，正式开放前务必改 false')
})
