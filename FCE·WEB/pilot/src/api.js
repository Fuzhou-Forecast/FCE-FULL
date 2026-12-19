// Flycleard·FCE 飞控子站 API 封装 + 本地演示模式
//
// API_BASE 留空 = 本地演示模式：注册/验证/登录/找回全流程在浏览器本地模拟，
// "验证邮件"以模拟链接形式直接展示在页面上，可无后端整系统测试。
// 填写 API_BASE 后切换真实后端（fsd/pilot/server）：
//   注册第一步 POST /api/users/register/request { cid, username, email, password }
//              → 后端校验并发送确认链接邮件（单个签名 token，点击不产生副作用）
//   注册第二步 POST /api/users/register/verify { token } → 正式创建账号
//   登录       POST /api/users/sessions { username, password }
//   找回第一步 POST /api/users/password_reset/request { email }
//   找回校验   POST /api/users/password_reset/check { token }
//   找回确认   POST /api/users/password_reset/confirm { token, new_password }
import { API_BASE } from './config'

const USE_MOCK = !API_BASE

const TOKEN_KEY = 'flycleard_token'
const FLUSH_TOKEN_KEY = 'flycleard_flush_token'

export function getToken() {
  return localStorage.getItem(TOKEN_KEY) || ''
}

export function saveTokens(token, flushToken) {
  localStorage.setItem(TOKEN_KEY, token)
  localStorage.setItem(FLUSH_TOKEN_KEY, flushToken)
}

export function clearTokens() {
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(FLUSH_TOKEN_KEY)
}

/* ---------------- 本地演示模式（localStorage 模拟后端） ---------------- */

const MOCK_USERS_KEY = 'flycleard_mock_users'
const MOCK_PENDING_KEY = 'flycleard_mock_pending'

const mockUsers = () => JSON.parse(localStorage.getItem(MOCK_USERS_KEY) || '[]')
const saveMockUsers = (u) => localStorage.setItem(MOCK_USERS_KEY, JSON.stringify(u))
const mockPending = () => JSON.parse(localStorage.getItem(MOCK_PENDING_KEY) || '{}')
const saveMockPending = (p) => localStorage.setItem(MOCK_PENDING_KEY, JSON.stringify(p))

function mockToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(24)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

function mockPutPending(type, data) {
  const pending = mockPending()
  const token = mockToken()
  pending[token] = { type, ...data, expire: Date.now() + 15 * 60 * 1000 }
  saveMockPending(pending)
  return token
}

function mockTakePending(token, type) {
  const pending = mockPending()
  const item = pending[token]
  if (!item || item.type !== type || Date.now() > item.expire) {
    return { ok: false, message: '链接无效或已过期，请重新获取' }
  }
  delete pending[token]
  saveMockPending(pending)
  return { ok: true, item }
}

function mockLogin(username, password) {
  const key = String(username).toLowerCase()
  const user = mockUsers().find(
    (u) =>
      String(u.cid) === String(username) ||
      u.username.toLowerCase() === key ||
      u.email.toLowerCase() === key,
  )
  if (!user || user.password !== password) {
    // 账号尚未完成邮箱验证时给出明确提示
    const pendingReg = Object.values(mockPending()).find(
      (p) =>
        p.type === 'register' &&
        Date.now() <= p.expire &&
        (String(p.cid) === key || p.username.toLowerCase() === key || p.email.toLowerCase() === key),
    )
    if (pendingReg) {
      return { ok: false, message: '邮箱未验证，请先点击验证邮件中的链接完成注册' }
    }
    return { ok: false, message: '用户名或密码错误' }
  }
  saveTokens(`mock-${user.cid}`, '')
  return {
    ok: true,
    message: '登录成功',
    user: { cid: user.cid, username: user.username, email: user.email, rating: user.rating },
  }
}

/** 注册页逐项可用性检测（true = 可用） */
export async function checkAvailability(params) {
  if (USE_MOCK) {
    const users = mockUsers()
    const pendingRegs = Object.values(mockPending()).filter((p) => p.type === 'register' && Date.now() <= p.expire)
    const data = {}
    if ('cid' in params) {
      data.cid =
        Number.isInteger(Number(params.cid)) &&
        Number(params.cid) > 0 &&
        !users.some((u) => String(u.cid) === String(params.cid)) &&
        !pendingRegs.some((p) => String(p.cid) === String(params.cid))
    }
    if ('username' in params) {
      const key = String(params.username).toLowerCase()
      data.username =
        !!key &&
        !users.some((u) => u.username.toLowerCase() === key) &&
        !pendingRegs.some((p) => p.username.toLowerCase() === key)
    }
    if ('email' in params) {
      const key = String(params.email).toLowerCase()
      data.email =
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(key) &&
        !users.some((u) => u.email.toLowerCase() === key) &&
        !pendingRegs.some((p) => p.email.toLowerCase() === key)
    }
    return { ok: true, data }
  }
  const qs = new URLSearchParams(params).toString()
  let res
  try {
    res = await fetch(`${API_BASE}/api/users/availability?${qs}`)
  } catch {
    return { ok: false, message: '无法连接飞控服务器' }
  }
  const body = await res.json().catch(() => null)
  if (res.ok && body?.data) return { ok: true, data: body.data }
  return { ok: false, message: body?.message || '检测失败' }
}

/* ---------------- 对外接口 ---------------- */

/* 网络异常统一兜底：连不上服务器时返回一个"伪响应"（json 里带可直接展示的提示），
   让各接口走同一条失败分支——否则 Promise 被拒绝，调用方会卡在"保存中…" */
async function safeFetch(url, options) {
  try {
    return await fetch(url, options)
  } catch {
    return {
      ok: false,
      status: 0,
      async json() {
        return { status: 'NETWORK_ERROR', message: '无法连接飞控服务器，请检查网络后重试' }
      },
    }
  }
}

async function postJson(path, payload) {
  let res
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  } catch {
    return { ok: false, message: '无法连接飞控服务器，请检查网络后重试' }
  }
  if (res.status === 404) {
    return { ok: false, message: '飞控服务暂未开放，请稍后再试或联系管理员' }
  }
  let body
  try {
    body = await res.json()
  } catch {
    return { ok: false, message: `服务器响应异常（HTTP ${res.status}）` }
  }
  return { ok: false, raw: body, status: body?.status, message: body?.message || `操作失败（HTTP ${res.status}）`, data: body?.data, devLink: body?.data?.devLink || body?.data?.link || '' }
}

/** 当前登录用户信息（auth=true 表示登录态失效，需要重新登录） */
export async function fetchMe() {
  let res
  try {
    res = await fetch(`${API_BASE}/api/me`, {
      headers: { Authorization: `Bearer ${getToken()}` },
    })
  } catch {
    return { ok: false, message: '无法连接飞控服务器' }
  }
  const body = await res.json().catch(() => null)
  if (res.ok && body?.data) return { ok: true, user: body.data }
  return { ok: false, auth: res.status === 401, message: body?.message || '登录状态失效' }
}

/** 登录 */
export async function login(username, password) {
  if (USE_MOCK) return mockLogin(username, password)
  const res = await postJson('/api/users/sessions', { username, password })
  if (res.raw?.data?.token) {
    saveTokens(res.raw.data.token, res.raw.data.flush_token || '')
    return { ok: true, message: res.message, user: res.raw.data.user }
  }
  return res
}

/** 注册第一步：校验并暂存注册信息，发送确认链接邮件 */
export async function sendRegisterMail({ cid, username, email, password }) {
  if (USE_MOCK) {
    const users = mockUsers()
    if (users.some((u) => u.email.toLowerCase() === email.toLowerCase())) {
      return { ok: false, message: '该邮箱已被注册' }
    }
    if (users.some((u) => String(u.cid) === String(cid))) {
      return { ok: false, message: '该 CID 已被注册' }
    }
    const token = mockPutPending('register', {
      cid: Number(cid), username, email: email.toLowerCase(), password,
    })
    return {
      ok: true,
      message: '验证邮件已发送',
      devLink: `${window.location.origin}/verify?token=${token}`,
    }
  }
  const res = await postJson('/api/users/register/request', { cid: Number(cid), username, email, password })
  if (res.status === 'SEND_EMAIL_SUCCESS') return { ok: true, message: res.message, devLink: res.devLink }
  return res
}

/** 注册第二步：确认链接 → 正式创建账号 */
export async function verifyRegister(token) {
  if (USE_MOCK) {
    const take = mockTakePending(token, 'register')
    if (!take.ok) return take
    const users = mockUsers()
    users.push({
      cid: take.item.cid,
      username: take.item.username,
      email: take.item.email,
      password: take.item.password,
      rating: 1,
      createdAt: Date.now(),
    })
    saveMockUsers(users)
    return { ok: true, message: '注册成功' }
  }
  const res = await postJson('/api/users/register/verify', { token })
  if (res.status === 'REGISTER_SUCCESS') return { ok: true, message: res.message }
  return res
}

/** 找回密码第一步：校验邮箱并发送确认链接邮件 */
export async function requestPasswordReset(email) {
  if (USE_MOCK) {
    const user = mockUsers().find((u) => u.email.toLowerCase() === email.toLowerCase())
    if (!user) return { ok: false, message: '该邮箱未注册' }
    const token = mockPutPending('reset', { email: email.toLowerCase() })
    return {
      ok: true,
      message: '重置邮件已发送',
      devLink: `${window.location.origin}/reset-password?token=${token}`,
    }
  }
  const res = await postJson('/api/users/password_reset/request', { email })
  if (res.status === 'SEND_EMAIL_SUCCESS') return { ok: true, message: res.message, devLink: res.devLink }
  return res
}

/** 找回密码第二步：校验链接有效性，返回对应邮箱 */
export async function checkResetToken(token) {
  if (USE_MOCK) {
    const item = mockPending()[token]
    if (!item || item.type !== 'reset' || Date.now() > item.expire) {
      return { ok: false, message: '链接无效或已过期，请重新获取' }
    }
    return { ok: true, email: item.email }
  }
  const res = await postJson('/api/users/password_reset/check', { token })
  // 注意：postJson 的 ok 恒为 false（成功时也带 status），必须先看业务状态
  if (res.status === 'SUCCESS' && res.raw?.data) return { ok: true, email: res.raw.data.email }
  return res
}

/** 找回密码第三步：确认后设置新密码（立即生效） */
export async function confirmPasswordReset({ token, new_password }) {
  if (USE_MOCK) {
    const take = mockTakePending(token, 'reset')
    if (!take.ok) return take
    const users = mockUsers()
    const i = users.findIndex((u) => u.email.toLowerCase() === take.item.email.toLowerCase())
    if (i === -1) return { ok: false, message: '该邮箱未注册' }
    users[i].password = new_password
    saveMockUsers(users)
    return { ok: true, message: '密码重置成功' }
  }
  const res = await postJson('/api/users/password_reset/confirm', { token, new_password })
  if (res.status === 'PASSWORD_RESET_SUCCESS') return { ok: true, message: res.message }
  return res
}


/* ---------------- 个人资料 / 头像 / 邮箱变更 ---------------- */

/** 修改个人资料（只提交变更字段；qq 与 avatar 互斥，后设置的生效） */
export async function updateProfile(payload) {
  if (USE_MOCK) return { ok: true, message: '资料已更新（演示模式）' }
  const res = await safeFetch(`${API_BASE}/api/users/profile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
    body: JSON.stringify(payload),
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?.status === 'SUCCESS') return { ok: true, message: body.message, user: body.data }
  return { ok: false, message: body?.message || '修改失败' }
}

/** 登录状态下修改密码（需旧密码） */
export async function changePassword(old_password, new_password) {
  if (USE_MOCK) return { ok: true, message: '密码已修改（演示模式）' }
  const res = await safeFetch(`${API_BASE}/api/users/password_change`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
    body: JSON.stringify({ old_password, new_password }),
  })
  const body = await res.json().catch(() => null)
  // 改密后后端会作废其它登录态，并换发一个新的给当前设备
  if (res.ok && body?.status === 'SUCCESS') return { ok: true, message: body.message, token: body.data?.token || '' }
  return { ok: false, message: body?.message || '修改失败' }
}

/** 邮箱变更第一步：向新邮箱发确认链接（5 分钟内有效） */
export async function requestEmailChange(new_email) {
  if (USE_MOCK) return { ok: true, message: '确认邮件已发送（演示模式）' }
  const res = await safeFetch(`${API_BASE}/api/users/email/request`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
    body: JSON.stringify({ new_email }),
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?.status === 'SUCCESS') return { ok: true, message: body.message }
  return { ok: false, message: body?.message || '发送失败' }
}

/** 邮箱变更第二步：确认链接 → 正式变更邮箱 */
export async function confirmEmailChange(token) {
  if (USE_MOCK) return { ok: true, message: '邮箱变更成功（演示模式）' }
  const res = await safeFetch(`${API_BASE}/api/users/email/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?.status === 'SUCCESS') return { ok: true, message: body.message, user: body.data }
  return { ok: false, message: body?.message || '变更失败' }
}

/** 头像地址（letter 类型由前端自绘首字母） */
export function avatarUrl(user) {
  if (!user) return null
  if (user.avatarType === 'qq' && user.qq) {
    return `https://q1.qlogo.cn/g?b=qq&nk=${user.qq}&s=100`
  }
  if (user.avatarType === 'custom') {
    return `${API_BASE}/api/avatars/${user.cid}?t=${user.updatedAt || Date.now()}`
  }
  return null
}

/* ---------------- 管理后台：活动管理 ---------------- */

/** 修改用户管理面板权限（位掩码） */
export async function adminSetUserPerms(cid, perms) {
  const res = await safeFetch(`${API_BASE}/api/admin/users/${cid}/adminperms`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
    body: JSON.stringify({ perms }),
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?.status === 'SUCCESS') return { ok: true, message: body.message }
  return { ok: false, message: body?.message || '修改失败' }
}

/** 发布公告 */
export async function adminAddAnnouncement(item) {
  const res = await safeFetch(`${API_BASE}/api/admin/announcements`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
    body: JSON.stringify(item),
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?.status === 'SUCCESS') return { ok: true, message: body.message }
  return { ok: false, message: body?.message || '发布失败' }
}

/** 编辑公告 */
export async function adminUpdateAnnouncement(id, item) {
  const res = await safeFetch(`${API_BASE}/api/admin/announcements/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
    body: JSON.stringify(item),
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?.status === 'SUCCESS') return { ok: true, message: body.message }
  return { ok: false, message: body?.message || '保存失败' }
}

/** 首页公告（服务端已按登录账号过滤：定向公告只对接收人返回） */
export async function fetchAnnouncements() {
  const res = await safeFetch(`${API_BASE}/api/announcements`, {
    headers: { Authorization: `Bearer ${getToken()}` },
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?.data) return { ok: true, list: body.data }
  return { ok: false, list: [] }
}

/** 管理端：全部公告（含已过期、含定向给别人的） */
export async function adminListAnnouncements() {
  const res = await safeFetch(`${API_BASE}/api/admin/announcements`, {
    headers: { Authorization: `Bearer ${getToken()}` },
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?.status === 'SUCCESS') return { ok: true, list: body.data || [] }
  return { ok: false, list: [], message: body?.message || '公告加载失败' }
}

/** 管理：编辑活动（含状态 / 席位） */
export async function adminUpdateActivity(id, payload) {
  const res = await safeFetch(`${API_BASE}/api/admin/activities/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
    body: JSON.stringify(payload),
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?.status === 'SUCCESS') return { ok: true, message: body.message, data: body.data }
  return { ok: false, message: body?.message || '修改失败' }
}

/** 管理：修改用户飞控标志（solo / um / programTower） */
export async function adminSetUserFlags(cid, flags) {
  const res = await safeFetch(`${API_BASE}/api/admin/users/${cid}/flags`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
    body: JSON.stringify(flags),
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?.status === 'SUCCESS') return { ok: true, message: body.message }
  return { ok: false, message: body?.message || '修改失败' }
}

/** 删除公告 */
export async function adminDeleteAnnouncement(id) {
  const res = await safeFetch(`${API_BASE}/api/admin/announcements/${id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${getToken()}` },
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?.status === 'SUCCESS') return { ok: true, message: body.message }
  return { ok: false, message: body?.message || '删除失败' }
}

/** 管理端：全部工单 */
export async function adminListTickets() {
  const res = await safeFetch(`${API_BASE}/api/admin/tickets`, {
    headers: { Authorization: `Bearer ${getToken()}` },
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?.status === 'SUCCESS') return { ok: true, list: body.data || [] }
  return { ok: false, message: body?.message || '查询失败' }
}

/** 管理端：回复工单 */
export async function adminReplyTicket(id, text) {
  const res = await safeFetch(`${API_BASE}/api/admin/tickets/${id}/reply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
    body: JSON.stringify({ text }),
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?.status === 'SUCCESS') return { ok: true, message: body.message }
  return { ok: false, message: body?.message || '回复失败' }
}

/** 用户：提交工单（type/title/content/attachments:[{name,size,b64}]） */
export async function createTicket(payload) {
  const res = await safeFetch(`${API_BASE}/api/tickets`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
    body: JSON.stringify(payload),
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?.status === 'SUCCESS') return { ok: true, message: body.message, data: body.data }
  return { ok: false, message: body?.message || '提交失败' }
}

/** 工单通道开关状态 */
export async function fetchTicketSettings() {
  const res = await safeFetch(`${API_BASE}/api/ticket-settings`)
  const body = await res.json().catch(() => null)
  if (res.ok && body?.data) return { ok: true, open: body.data.open }
  return { ok: true, open: true }
}

/** 管理端：切换工单通道接收状态 */
export async function adminSetTicketSettings(open) {
  const res = await safeFetch(`${API_BASE}/api/admin/tickets/settings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
    body: JSON.stringify({ open }),
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?.status === 'SUCCESS') return { ok: true, message: body.message }
  return { ok: false, message: body?.message || '操作失败' }
}

/** 下载工单附件（带鉴权头，避免 token 出现在 URL） */
export async function downloadTicketFile(ticketId, idx, name) {
  const res = await safeFetch(`${API_BASE}/api/ticket-files/${ticketId}/${idx}`, {
    headers: { Authorization: `Bearer ${getToken()}` },
  })
  if (!res.ok) return { ok: false, message: '附件下载失败' }
  let blob
  try {
    blob = await res.blob()
  } catch {
    return { ok: false, message: '附件下载失败' }
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name || 'attachment'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 3000)
  return { ok: true }
}

/** 我的管制履历 */
export async function fetchMyRecords() {
  const res = await safeFetch(`${API_BASE}/api/my/records`, {
    headers: { Authorization: `Bearer ${getToken()}` },
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?.status === 'SUCCESS') return { ok: true, list: body.data || [] }
  return { ok: false, list: [] }
}

/** 管理：新增履历 */
export async function adminAddRecord(payload) {
  const res = await safeFetch(`${API_BASE}/api/admin/records`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
    body: JSON.stringify(payload),
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?.status === 'SUCCESS') return { ok: true, message: body.message }
  return { ok: false, message: body?.message || '记录失败' }
}

/** 管理：查询用户履历 */
export async function adminListRecords(cid) {
  const res = await safeFetch(`${API_BASE}/api/admin/records?cid=${cid}`, {
    headers: { Authorization: `Bearer ${getToken()}` },
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?.status === 'SUCCESS') return { ok: true, list: body.data || [] }
  return { ok: false, list: [] }
}

/** 我的最新管制申请（进度页） */
export async function fetchMyAtcApplication() {
  const res = await safeFetch(`${API_BASE}/api/my/atc-application`, {
    headers: { Authorization: `Bearer ${getToken()}` },
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?.status === 'SUCCESS') return { ok: true, data: body.data }
  return { ok: false, data: null }
}

/** 取消待审核的管制申请 */
export async function cancelMyAtcApplication() {
  const res = await safeFetch(`${API_BASE}/api/my/atc-application/cancel`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${getToken()}` },
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?.status === 'SUCCESS') return { ok: true, message: body.message }
  return { ok: false, message: body?.message || '取消失败' }
}

/** 管理：管制申请列表 */
export async function adminListAtcApplications() {
  const res = await safeFetch(`${API_BASE}/api/admin/atc-applications`, {
    headers: { Authorization: `Bearer ${getToken()}` },
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?.status === 'SUCCESS') return { ok: true, list: body.data || [] }
  return { ok: false, list: [] }
}

/** 管理：审核管制申请（同意授予 S1 / 拒绝需理由） */
export async function adminReviewAtcApplication(id, approve, noteOrReason) {
  const res = await safeFetch(`${API_BASE}/api/admin/atc-applications/${id}/review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
    body: JSON.stringify(approve ? { approve: true, note: noteOrReason } : { approve: false, rejectReason: noteOrReason }),
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?.status === 'SUCCESS') return { ok: true, message: body.message }
  return { ok: false, message: body?.message || '操作失败' }
}

/** 网页提交飞行计划（转发给连飞服务器） */
export async function submitFlightPlan(payload) {
  if (USE_MOCK) return { ok: true, message: '已提交（演示模式）' }
  const res = await safeFetch(`${API_BASE}/api/flightplan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
    body: JSON.stringify(payload),
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?.status === 'SUCCESS') return { ok: true, message: body.message }
  return { ok: false, message: body?.message || '提交失败' }
}

/** 提交管制员申请 */
export async function submitAtcApplication(payload) {
  const res = await safeFetch(`${API_BASE}/api/atc-application`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
    body: JSON.stringify(payload),
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?.status === 'SUCCESS') return { ok: true, message: body.message }
  return { ok: false, message: body?.message || '提交失败' }
}

export async function adminAddActivity(item) {
  if (USE_MOCK) return { ok: true, message: '已发布（演示模式）' }
  const res = await safeFetch(`${API_BASE}/api/admin/activities`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
    body: JSON.stringify(item),
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?.status === 'SUCCESS') return { ok: true, message: body.message }
  return { ok: false, message: body?.message || '发布失败' }
}

export async function adminDeleteActivity(id) {
  if (USE_MOCK) return { ok: true, message: '已删除（演示模式）' }
  const res = await safeFetch(`${API_BASE}/api/admin/activities/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${getToken()}` },
  })
  const body = await res.json().catch(() => null)
  if (res.ok && body?.status === 'SUCCESS') return { ok: true, message: body.message }
  return { ok: false, message: body?.message || '删除失败' }
}
