<script setup>
import { ref, onBeforeUnmount } from 'vue'
import logoCut from '../assets/img/logo-cut.png'
import ShowcasePanel from './ShowcasePanel.vue'
import CaptchaField from './CaptchaField.vue'
import ThemeToggle from './ThemeToggle.vue'
import { PLATFORM_FULL_NAME } from '../config'
import { sendRegisterMail, checkAvailability } from '../api'

/* 可用性检测的请求序号：慢响应回来时如果输入已变，就丢弃，避免旧结果覆盖新结果 */
let availSeq = { cid: 0, username: 0, email: 0 }

const cid = ref('')
const username = ref('')
const email = ref('')
const password = ref('')
const password2 = ref('')
const loading = ref(false)
const error = ref('')
const sent = ref(false)
const devLink = ref('')
const countdown = ref(0)
const captcha = ref(null)
let timer = null

/* 逐项即时检测：输入框失焦即检测该项，可用=绿勾 / 不可用=红叉 */
// null = 未检测
const avail = ref({ cid: null, username: null, email: null, password2: null })

function onBlurCid() {
  const v = cid.value.trim()
  // 与后端同一规则：纯数字、1~9 位（Number() 会把 "1e3" 之类也当成数字）
  if (!/^\d{1,9}$/.test(v)) {
    avail.value.cid = false
    return
  }
  const seq = ++availSeq.cid
  checkAvailability({ cid: v }).then((r) => {
    if (r.ok && seq === availSeq.cid) avail.value.cid = !!r.data?.cid
  })
}

function onBlurUsername() {
  const v = username.value.trim()
  if (!v) {
    avail.value.username = false
    return
  }
  const seq = ++availSeq.username
  checkAvailability({ username: v }).then((r) => {
    if (r.ok && seq === availSeq.username) avail.value.username = !!r.data?.username
  })
}

function onBlurEmail() {
  const v = email.value.trim()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) {
    avail.value.email = false
    return
  }
  const seq = ++availSeq.email
  checkAvailability({ email: v }).then((r) => {
    if (r.ok && seq === availSeq.email) avail.value.email = !!r.data?.email
  })
}

onBeforeUnmount(() => clearInterval(timer))

function onBlurPassword2() {
  avail.value.password2 = password2.value.length >= 6 && password2.value === password.value
}

function startCountdown(seconds) {
  countdown.value = seconds
  clearInterval(timer)
  timer = setInterval(() => {
    countdown.value -= 1
    if (countdown.value <= 0) clearInterval(timer)
  }, 1000)
}

async function onSend() {
  error.value = ''
  const cidText = cid.value.trim()
  const cidNum = Number(cidText)
  if (!/^\d{1,9}$/.test(cidText)) {
    error.value = '请输入正确的 CID（纯数字）'
    return
  }
  if (!username.value.trim()) {
    error.value = '请输入用户名'
    return
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim())) {
    error.value = '请输入正确的邮箱地址'
    return
  }
  if (password.value.length < 6) {
    error.value = '密码至少 6 位'
    return
  }
  if (password2.value !== password.value) {
    error.value = '两次输入的密码不一致'
    return
  }
  if (!captcha.value.passed()) {
    error.value = '验证码不对，请重新计算'
    captcha.value.refresh()
    return
  }

  loading.value = true
  const res = await sendRegisterMail({
    cid: cidNum,
    username: username.value.trim(),
    email: email.value.trim(),
    password: password.value,
  })
  loading.value = false

  if (res.ok) {
    // 注册信息由后端暂存，点击邮件链接二次确认后才会正式创建账号
    sent.value = true
    devLink.value = res.devLink || ''
    startCountdown(60)
  } else {
    error.value = res.message
    if (/EMAIL_SEND_INTERVAL|秒后重试/.test(res.message || '')) startCountdown(60)
  }
}
</script>

<template>
  <div class="login-page">
    <ShowcasePanel />

    <div class="brand-row">
      <a class="brand" href="/">
        <img class="brand-logo" :src="logoCut" alt="Flycleard logo" />
        <span class="brand-name">{{ PLATFORM_FULL_NAME }}</span>
      </a>
      <ThemeToggle />
    </div>

    <section class="form-card">
      <h1 class="title">注册账号</h1>
      <p class="subtitle">创建你的飞控连飞账号</p>

      <template v-if="!sent">
        <form class="form" @submit.prevent="onSend">
          <label class="field">
            <span class="field-label">CID</span>
            <div class="input-wrap">
              <input v-model="cid" class="input" type="text" inputmode="numeric" placeholder="请输入cid" @blur="onBlurCid" />
              <span v-if="avail.cid !== null" class="status" :class="avail.cid ? 'ok' : 'bad'">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path v-if="avail.cid" d="m4 12.5 5 5L20 6.5" />
                  <path v-else d="M6 6l12 12M18 6 6 18" />
                </svg>
              </span>
            </div>
          </label>

          <label class="field">
            <span class="field-label">用户名</span>
            <div class="input-wrap">
              <input v-model="username" class="input" type="text" name="username" placeholder="请输入用户名" @blur="onBlurUsername" />
              <span v-if="avail.username !== null" class="status" :class="avail.username ? 'ok' : 'bad'">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path v-if="avail.username" d="m4 12.5 5 5L20 6.5" />
                  <path v-else d="M6 6l12 12M18 6 6 18" />
                </svg>
              </span>
            </div>
          </label>

          <label class="field">
            <span class="field-label">邮箱</span>
            <div class="input-wrap">
              <input v-model="email" class="input" type="email" name="email" autocomplete="email" placeholder="请输入邮箱" @blur="onBlurEmail" />
              <span v-if="avail.email !== null" class="status" :class="avail.email ? 'ok' : 'bad'">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path v-if="avail.email" d="m4 12.5 5 5L20 6.5" />
                  <path v-else d="M6 6l12 12M18 6 6 18" />
                </svg>
              </span>
            </div>
          </label>

          <label class="field">
            <span class="field-label">密码</span>
            <input v-model="password" class="input" type="password" name="new-password" autocomplete="new-password" placeholder="请输入密码" />
          </label>

          <label class="field">
            <span class="field-label">确认密码</span>
            <div class="input-wrap">
              <input v-model="password2" class="input" type="password" name="confirm-password" autocomplete="new-password" placeholder="请确认密码" @blur="onBlurPassword2" />
              <span v-if="avail.password2 !== null" class="status" :class="avail.password2 ? 'ok' : 'bad'">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path v-if="avail.password2" d="m4 12.5 5 5L20 6.5" />
                  <path v-else d="M6 6l12 12M18 6 6 18" />
                </svg>
              </span>
            </div>
          </label>

          <CaptchaField ref="captcha" />

          <p v-if="error" class="message error">{{ error }}</p>

          <button class="submit" type="submit" :disabled="loading || countdown > 0">
            {{ loading ? '发送中…' : countdown > 0 ? `重新发送（${countdown}s）` : '发送验证邮件' }}
          </button>
        </form>

        <p class="hint">
          已有账号？<a class="link" href="#/login">返回登录</a>
          <span class="sep">·</span>
          遇到问题？<a class="link" href="https://qm.qq.com/q/flMGOAUda0" target="_blank" rel="noopener noreferrer">官方群聊</a>
        </p>
      </template>

      <template v-else>
        <div class="sent-box">
          <p class="sent-title">验证邮件已发送</p>
          <p class="sent-text">
            已向 <b>{{ email }}</b> 发送验证邮件，请点击邮件中的链接完成验证（15 分钟内有效）。
          </p>
          <p v-if="devLink" class="sent-text dev">
            本地测试模式 · 模拟邮件链接：<a class="link" :href="devLink">点击打开验证确认页</a>
          </p>
          <!-- 没收到邮件：倒计时结束后可回到表单重新发送 -->
          <button class="submit" type="button" :disabled="countdown > 0" @click="sent = false">
            {{ countdown > 0 ? `重新发送（${countdown}s）` : '没收到邮件？重新发送' }}
          </button>
        </div>
        <p class="hint">已有账号？<a class="link" href="#/login">返回登录</a></p>
      </template>
    </section>
  </div>
</template>

<style scoped>
.login-page {
  position: relative;
  min-height: 100svh;
  overflow: hidden;
}

.brand-row {
  position: absolute;
  top: 24px;
  left: clamp(24px, 4vw, 48px);
  z-index: 3;
  display: flex;
  align-items: center;
  gap: 12px;
}

.brand {
  display: flex;
  align-items: center;
  gap: 12px;
}

.input-wrap {
  position: relative;
  flex: 1;
}

.input-wrap .input {
  padding-right: 36px;
}

.status {
  position: absolute;
  right: 12px;
  top: 50%;
  translate: 0 -50%;
  width: 18px;
  height: 18px;
}

.status.ok {
  color: var(--ok);
}

.status.bad {
  color: var(--danger);
}

.brand-logo {
  height: 32px;
  width: auto;
}

.brand-name {
  font-size: 19px;
  font-weight: 600;
  color: var(--text);
  text-shadow: 0 1px 8px rgba(0, 0, 0, 0.5);
}

.form-card {
  position: relative;
  z-index: 2;
  width: min(460px, calc(100vw - clamp(24px, 16vw, 240px) - 32px));
  margin-left: clamp(24px, 16vw, 240px);
  padding: clamp(72px, 12vh, 120px) 0 clamp(48px, 8vh, 80px);
  min-height: 100svh;
  display: flex;
  flex-direction: column;
  justify-content: center;
}

.title {
  font-size: 29px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-shadow: 0 1px 10px rgba(0, 0, 0, 0.4);
}

.subtitle {
  color: var(--text);
  opacity: 0.85;
  font-size: 11.5px;
  margin: 8px 0 24px;
  text-shadow: 0 1px 8px rgba(0, 0, 0, 0.4);
}

.field {
  display: block;
  margin-bottom: 16px;
}

.field-label {
  display: block;
  font-size: 12px;
  color: var(--text);
  opacity: 0.85;
  margin-bottom: 6px;
}

.input {
  width: 100%;
  padding: 11px 14px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--panel-strong);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
  color: var(--text);
  outline: none;
  transition: border-color 0.2s;
}

.input::placeholder {
  color: rgba(159, 178, 204, 0.6);
}

.input:focus {
  border-color: var(--accent);
}

.message {
  font-size: 11.5px;
  margin: 2px 0 12px;
}

.message.error {
  color: var(--danger);
}

.submit {
  width: 100%;
  padding: 12px;
  border-radius: 8px;
  background: var(--accent);
  color: var(--on-accent);
  font-weight: 600;
  letter-spacing: 0.2em;
  transition: background 0.2s;
}

.submit:hover {
  background: var(--accent-strong);
}

.submit:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.sent-box {
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel-strong);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
  padding: 20px;
}

.sent-title {
  font-size: 16px;
  font-weight: 600;
  margin-bottom: 10px;
}

.sent-text {
  font-size: 11.5px;
  color: var(--text-dim);
  margin-bottom: 8px;
}

.sent-text b {
  color: var(--text);
}

.hint {
  margin-top: 20px;
  font-size: 12px;
  color: var(--text-dim);
  text-shadow: 0 1px 8px rgba(0, 0, 0, 0.4);
}

.link {
  color: var(--accent);
}

.link:hover {
  text-decoration: underline;
}

.sep {
  margin: 0 8px;
  opacity: 0.5;
}

@media (max-width: 700px) {
  .form-card {
    width: calc(100vw - 48px);
    margin-left: 24px;
    padding: 80px 0 48px;
  }
}
</style>
