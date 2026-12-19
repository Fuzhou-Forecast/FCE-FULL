<script setup>
import { ref, onBeforeUnmount } from 'vue'
import logoCut from '../assets/img/logo-cut.png'
import ShowcasePanel from './ShowcasePanel.vue'
import CaptchaField from './CaptchaField.vue'
import ThemeToggle from './ThemeToggle.vue'
import { PLATFORM_FULL_NAME } from '../config'
import { requestPasswordReset } from '../api'

const email = ref('')
const loading = ref(false)
const error = ref('')
const sent = ref(false)
const devLink = ref('')
const countdown = ref(0)
const captcha = ref(null)
let timer = null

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
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim())) {
    error.value = '请输入正确的邮箱地址'
    return
  }
  if (!captcha.value.passed()) {
    error.value = '验证码不对，请重新计算'
    captcha.value.refresh()
    return
  }

  loading.value = true
  const res = await requestPasswordReset(email.value.trim())
  loading.value = false

  if (res.ok) {
    sent.value = true
    devLink.value = res.devLink || ''
    startCountdown(60)
  } else {
    error.value = res.message
    if (/EMAIL_SEND_INTERVAL|秒后重试|次数过多/.test(res.message || '')) startCountdown(60)
  }
}

onBeforeUnmount(() => clearInterval(timer))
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
      <h1 class="title">找回密码</h1>
      <p class="subtitle">输入注册时的邮箱，我们会发送一封重置密码的邮件</p>

      <template v-if="!sent">
        <form class="form" @submit.prevent="onSend">
          <label class="field">
            <span class="field-label">邮箱</span>
            <input v-model="email" class="input" type="email" name="email" autocomplete="email" placeholder="注册时使用的邮箱" />
          </label>

          <CaptchaField ref="captcha" />

          <p v-if="error" class="message error">{{ error }}</p>

          <button class="submit" type="submit" :disabled="loading || countdown > 0">
            {{ loading ? '发送中…' : countdown > 0 ? `重新发送（${countdown}s）` : '发送重置邮件' }}
          </button>
        </form>

        <p class="hint">
          想起来了？<a class="link" href="#/login">返回登录</a>
          <span class="sep">·</span>
          遇到问题？<a class="link" href="https://qm.qq.com/q/flMGOAUda0" target="_blank" rel="noopener noreferrer">官方群聊</a>
        </p>
      </template>

      <template v-else>
        <div class="sent-box">
          <p class="sent-title">重置邮件已发送</p>
          <p class="sent-text">
            已向 <b>{{ email }}</b> 发送重置邮件，请点击邮件中的链接设置新密码（15 分钟内有效，确认前密码不会改变）。
          </p>
          <p v-if="devLink" class="sent-text dev">
            本地测试模式 · 模拟邮件链接：<a class="link" :href="devLink">点击打开重置确认页</a>
          </p>
          <!-- 没收到邮件：倒计时结束后可回到表单重新发送 -->
          <button class="submit" type="button" :disabled="countdown > 0" @click="sent = false">
            {{ countdown > 0 ? `重新发送（${countdown}s）` : '没收到邮件？重新发送' }}
          </button>
        </div>
        <p class="hint">想起来了？<a class="link" href="#/login">返回登录</a></p>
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
