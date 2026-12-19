<script setup>
import { ref } from 'vue'
import logoCut from '../assets/img/logo-cut.png'
import { PLATFORM_FULL_NAME } from '../config'
import { confirmEmailChange } from '../api'

// 邮件里的确认链接：/email-verify?token=<签名token>
// 点击链接无副作用；网页内点"确认变更"才正式改邮箱（防误触）
const token = new URLSearchParams(window.location.search).get('token') || ''

const step = ref(token ? 'confirm' : 'error')
const error = ref(step.value === 'error' ? '链接不完整（缺少验证凭证），请重新在个人中心发起邮箱变更' : '')
const loading = ref(false)
const newEmail = ref('')

async function onConfirm() {
  error.value = ''
  loading.value = true
  const res = await confirmEmailChange(token)
  loading.value = false
  if (res.ok) {
    newEmail.value = res.user?.email || ''
    step.value = 'done'
  } else {
    step.value = 'error'
    error.value = res.message
  }
}
</script>

<template>
  <div class="login-page">
    <a class="brand" href="/">
      <img class="brand-logo" :src="logoCut" alt="Flycleard logo" />
      <span class="brand-name">{{ PLATFORM_FULL_NAME }}</span>
    </a>

    <section class="form-card">
      <template v-if="step === 'confirm'">
        <h1 class="title">邮箱变更确认</h1>
        <p class="subtitle">确认将该账号的邮箱变更为链接中指定的新邮箱吗？确认后立即生效。</p>
        <div class="actions">
          <button class="submit" type="button" :disabled="loading" @click="onConfirm">
            {{ loading ? '提交中…' : '确认变更' }}
          </button>
          <a class="ghost-btn" href="/dashboard">返回飞控</a>
        </div>
      </template>

      <template v-else-if="step === 'done'">
        <h1 class="title">变更成功</h1>
        <p class="subtitle">邮箱已变更为 {{ newEmail }}，后续验证邮件将发送至新邮箱。</p>
        <div class="actions">
          <a class="submit as-link" href="/dashboard">返回飞控</a>
        </div>
      </template>

      <template v-else>
        <h1 class="title">无法完成变更</h1>
        <p class="message error">{{ error }}</p>
        <div class="actions">
          <a class="submit as-link" href="/dashboard">返回飞控</a>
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
  background: var(--bg);
}

.brand {
  position: absolute;
  top: 24px;
  left: clamp(24px, 4vw, 48px);
  z-index: 3;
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
}

.subtitle {
  color: var(--text-dim);
  font-size: 12.5px;
  margin: 8px 0 24px;
}

.message {
  font-size: 12.5px;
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
</style>
