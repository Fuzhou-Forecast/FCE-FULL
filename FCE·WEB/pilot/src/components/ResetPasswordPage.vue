<script setup>
import { ref } from 'vue'
import logoCut from '../assets/img/logo-cut.png'
import ShowcasePanel from './ShowcasePanel.vue'
import ThemeToggle from './ThemeToggle.vue'
import { PLATFORM_FULL_NAME } from '../config'
import { checkResetToken, confirmPasswordReset } from '../api'

// 重置邮件里的链接：/reset-password?token=<签名token>
// 点击链接本身不产生任何副作用；网页内点"确认重置"后才能设置新密码（防误触）
const token = new URLSearchParams(window.location.search).get('token') || ''

const step = ref('confirm') // confirm | reset | submitting | done
const error = ref('')
const loading = ref(false)
const resetEmail = ref('')
const newPassword = ref('')
const confirmPassword = ref('')
const jumpSeconds = ref(3)
let jumpTimer = null

async function onConfirm() {
  error.value = ''
  if (!token) {
    error.value = '链接不完整（缺少验证凭证），请重新申请找回密码'
    return
  }
  loading.value = true
  const res = await checkResetToken(token)
  loading.value = false
  if (res.ok) {
    resetEmail.value = res.email
    step.value = 'reset'
  } else {
    error.value = res.message
  }
}

async function onReset() {
  error.value = ''
  if (newPassword.value.length < 6) {
    error.value = '新密码至少 6 位'
    return
  }
  if (newPassword.value !== confirmPassword.value) {
    error.value = '两次输入的密码不一致'
    return
  }
  loading.value = true
  const res = await confirmPasswordReset({ token, new_password: newPassword.value })
  loading.value = false
  if (res.ok) {
    // 重置立即生效：倒计时后自动跳回登录页
    step.value = 'done'
    jumpSeconds.value = 3
    jumpTimer = setInterval(() => {
      jumpSeconds.value -= 1
      if (jumpSeconds.value <= 0) {
        clearInterval(jumpTimer)
        window.location.hash = '#/login'
      }
    }, 1000)
  } else {
    error.value = res.message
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
      <!-- 二次确认页 -->
      <template v-if="step === 'confirm'">
        <h1 class="title">重置密码确认</h1>
        <p class="subtitle">点击下方按钮确认你要重置密码，确认后即可设置新密码，新密码立即生效。</p>
        <p v-if="error" class="message error">{{ error }}</p>
        <div class="actions">
          <button class="submit" type="button" :disabled="loading || !token" @click="onConfirm">
            {{ loading ? '校验中…' : '确认重置' }}
          </button>
          <a class="ghost-btn" href="#/login">返回登录</a>
        </div>
      </template>

      <!-- 新密码表单 -->
      <template v-else-if="step === 'reset'">
        <h1 class="title">设置新密码</h1>
        <p class="subtitle">为 <b>{{ resetEmail }}</b> 设置新密码，提交后立即生效</p>
        <form class="form" @submit.prevent="onReset">
          <label class="field">
            <span class="field-label">新密码</span>
            <input v-model="newPassword" class="input" type="password" name="new-password" autocomplete="new-password" placeholder="至少 6 位" />
          </label>
          <label class="field">
            <span class="field-label">确认新密码</span>
            <input v-model="confirmPassword" class="input" type="password" name="confirm-password" autocomplete="new-password" placeholder="再输入一遍" />
          </label>
          <p v-if="error" class="message error">{{ error }}</p>
          <button class="submit" type="submit" :disabled="loading">
            {{ loading ? '提交中…' : '确认重置' }}
          </button>
        </form>
        <p class="hint"><a class="link" href="#/login">返回登录</a></p>
      </template>

      <!-- 提交中 -->
      <template v-else-if="step === 'submitting'">
        <h1 class="title">正在重置密码…</h1>
      </template>

      <!-- 完成 -->
      <template v-else-if="step === 'done'">
        <h1 class="title">重置成功</h1>
        <p class="subtitle">密码已重置并立即生效（无论在哪台设备上重置）。{{ jumpSeconds }} 秒后跳转到登录页…</p>
        <div class="actions">
          <a class="submit as-link" href="#/login">立即前往登录</a>
        </div>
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

.subtitle b {
  color: var(--on-accent);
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

.actions {
  display: flex;
  flex-direction: column;
  gap: 12px;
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
  display: block;
  text-align: center;
}

.submit:hover {
  background: var(--accent-strong);
}

.submit:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.ghost-btn {
  width: 100%;
  padding: 11px;
  border-radius: 8px;
  border: 1px solid var(--line);
  text-align: center;
  color: var(--text-dim);
  transition: color 0.2s, border-color 0.2s;
}

.ghost-btn:hover {
  color: var(--text);
  border-color: var(--accent);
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

@media (max-width: 700px) {
  .form-card {
    width: calc(100vw - 48px);
    margin-left: 24px;
    padding: 80px 0 48px;
  }
}
</style>
