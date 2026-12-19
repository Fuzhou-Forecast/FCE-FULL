<script setup>
import { ref } from 'vue'
import logoCut from '../assets/img/logo-cut.png'
import ThemeToggle from './ThemeToggle.vue'
import { PLATFORM_FULL_NAME } from '../config'
import { verifyRegister } from '../api'

// 邮件里的确认链接：/verify?token=<签名token>
// 点击链接本身不产生任何副作用；网页内点"确认验证"才会正式创建账号（防误触）
const token = new URLSearchParams(window.location.search).get('token') || ''

const step = ref(token ? 'confirm' : 'error')
const error = ref(step.value === 'error' ? '链接不完整（缺少验证凭证），请回到注册页重新获取验证邮件' : '')
const loading = ref(false)

async function onConfirm() {
  error.value = ''
  loading.value = true
  const res = await verifyRegister(token)
  loading.value = false
  if (res.ok) {
    step.value = 'done'
  } else {
    step.value = 'error'
    error.value = res.message
  }
}
</script>

<template>
  <div class="login-page">
    <div class="brand-row">
    <a class="brand" href="/">
      <img class="brand-logo" :src="logoCut" alt="Flycleard logo" />
      <span class="brand-name">{{ PLATFORM_FULL_NAME }}</span>
    </a>
      <ThemeToggle />
    </div>

    <section class="form-card">
      <!-- 确认页 -->
      <template v-if="step === 'confirm'">
        <h1 class="title">邮箱验证确认</h1>
        <p class="subtitle">确认完成邮箱验证吗？确认后账号创建成功，即可正常登录。</p>
        <div class="actions">
          <button class="submit" type="button" :disabled="loading" @click="onConfirm">
            {{ loading ? '提交中…' : '确认验证' }}
          </button>
          <a class="ghost-btn" href="#/login">返回登录</a>
        </div>
      </template>

      <!-- 完成 -->
      <template v-else-if="step === 'done'">
        <h1 class="title">验证成功</h1>
        <p class="subtitle">邮箱验证成功，账号已创建。你现在可以正常登录飞控了。</p>
        <div class="actions">
          <a class="submit as-link" href="#/login">前往登录</a>
        </div>
      </template>

      <!-- 出错（链接无效等） -->
      <template v-else>
        <h1 class="title">无法完成验证</h1>
        <p class="message error">{{ error }}</p>
        <div class="actions">
          <a class="submit as-link" href="#/register">重新注册</a>
          <a class="ghost-btn" href="#/login">返回登录</a>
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
  font-size: 11.5px;
  margin: 8px 0 24px;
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
</style>
