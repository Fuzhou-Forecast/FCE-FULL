<script setup>
import { onMounted, ref } from 'vue'
import logoCut from '../assets/img/logo-cut.png'
import ShowcasePanel from './ShowcasePanel.vue'
import CaptchaField from './CaptchaField.vue'
import ThemeToggle from './ThemeToggle.vue'
import { PLATFORM_FULL_NAME } from '../config'
import { login, getToken, fetchMe } from '../api'

const username = ref('')
const password = ref('')
const agreed = ref(false)
const loading = ref(false)
const error = ref('')
const success = ref(false)
const captcha = ref(null)

// 去站内协议页（《用户协议》《隐私政策》，#/legal/…）前暂存已填的账号和勾选状态（不存密码），
// 回到登录页时恢复一次；同时留个来路标记，协议页据此决定“返回”回哪里。登录成功后也会清掉。
const DRAFT_KEY = 'flycleard:login-draft'
const FROM_KEY = 'flycleard:legal-from'

function saveDraft() {
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ username: username.value, agreed: agreed.value }))
    sessionStorage.setItem(FROM_KEY, 'login')
  } catch {
    /* sessionStorage 不可用时忽略，只是返回后需要重填 */
  }
}

// 已登录（token 有效）时访问登录页自动进入仪表盘，实现“登录一次后自动登录”
onMounted(async () => {
  // 只恢复从协议页回来的这一次，读完即清：之后再到登录页仍是未勾选的初始状态
  try {
    const draft = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null')
    if (draft) {
      username.value = draft.username || ''
      agreed.value = !!draft.agreed
    }
  } catch {
    /* 草稿读不出来就当没有 */
  }
  try {
    sessionStorage.removeItem(DRAFT_KEY)
  } catch {
    /* 忽略 */
  }
  if (!getToken()) return
  const r = await fetchMe()
  if (r.ok) window.location.hash = '#/dashboard'
})

async function onSubmit() {
  error.value = ''
  if (!captcha.value.passed()) {
    error.value = '验证码不对，请重新计算'
    captcha.value.refresh()
    return
  }
  if (!username.value.trim() || !password.value) {
    error.value = '请输入账号和密码'
    return
  }
  if (!agreed.value) {
    error.value = '请先阅读并同意用户协议与隐私政策'
    return
  }
  loading.value = true
  const res = await login(username.value.trim(), password.value)
  loading.value = false
  if (res.ok) {
    try {
      sessionStorage.removeItem(DRAFT_KEY)
      sessionStorage.removeItem(FROM_KEY)
    } catch {
      /* 忽略 */
    }
    // 登录成功，进入飞控仪表盘
    window.location.hash = '#/dashboard'
  } else {
    error.value = res.message
    captcha.value.refresh()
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
      <h1 class="title">登录飞控</h1>
      <p class="subtitle">使用你的 CID / 用户名 / 邮箱登录</p>

      <form class="form" @submit.prevent="onSubmit">
        <label class="field">
          <span class="field-label">账号</span>
          <input
            v-model="username"
            class="input"
            type="text"
            name="username"
            autocomplete="username"
            placeholder="CID / 用户名 / 邮箱"
          />
        </label>

        <label class="field">
          <span class="field-label">密码</span>
          <input
            v-model="password"
            class="input"
            type="password"
            name="password"
            autocomplete="current-password"
            placeholder="密码"
          />
        </label>

        <CaptchaField ref="captcha" />

        <label class="agree">
          <input v-model="agreed" type="checkbox" name="agreement" />
          <!-- href 不能用 "#"：点了会清掉地址栏 hash，整页跳回封面页，已填的账号密码全丢 -->
          <!-- 协议全文是站内页面（#/legal/terms、#/legal/privacy），内容与文档站同一份 -->
          <span>我已阅读并同意<a class="link" href="#/legal/terms" @click="saveDraft">《用户协议》</a>与<a class="link" href="#/legal/privacy" @click="saveDraft">《隐私政策》</a></span>
        </label>

        <p v-if="error" class="message error">{{ error }}</p>

        <button class="submit" type="submit" :disabled="loading">
          {{ loading ? '登录中…' : '登 录' }}
        </button>
      </form>

      <p class="hint">
        还没有账号？<a class="link" href="#/register">注册新账号</a>
        <span class="sep">·</span>
        <a class="link" href="#/forgot">忘记密码？</a>
        <span class="sep">·</span>
        遇到问题？<a class="link" href="https://qm.qq.com/q/flMGOAUda0" target="_blank" rel="noopener noreferrer">官方群聊</a>
      </p>
    </section>
  </div>
</template>

<style scoped>
.login-page {
  position: relative;
  min-height: 100svh;
  overflow: hidden;
}

/* 页面左上角品牌 + 主题切换（logo 文字右侧） */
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
  font-size: 17px;
  font-weight: 600;
  color: var(--text);
  text-shadow: 0 1px 8px rgba(0, 0, 0, 0.5);
}

/* 登录卡片：浮在图片上，靠左放置，右侧留出更多留白 */
.form-card {
  position: relative;
  z-index: 2;
  width: min(460px, calc(100vw - clamp(20px, 7vw, 120px) - 32px));
  margin-left: clamp(20px, 7vw, 120px);
  padding: clamp(96px, 16vh, 140px) 0;
  min-height: 100svh;
  display: flex;
  flex-direction: column;
  justify-content: center;
}

.title {
  font-size: 27px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-shadow: 0 1px 10px rgba(0, 0, 0, 0.4);
}

.subtitle {
  color: var(--text);
  opacity: 0.85;
  font-size: 12px;
  margin: 8px 0 26px;
  text-shadow: 0 1px 8px rgba(0, 0, 0, 0.4);
}

.field {
  display: block;
  margin-bottom: 16px;
}

.field-label {
  display: block;
  font-size: 10px;
  color: var(--text);
  opacity: 0.85;
  margin-bottom: 6px;
}

.agree {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: 10px;
  color: var(--text-dim);
  margin-bottom: 16px;
  cursor: pointer;
}

.agree input[type='checkbox'] {
  margin-top: 3px;
  accent-color: var(--accent);
  flex-shrink: 0;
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

.captcha-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.refresh {
  font-size: 11.5px;
  color: var(--text-dim);
  transition: color 0.2s;
}

.refresh:hover {
  color: var(--text);
}

.captcha-row {
  display: flex;
  gap: 10px;
}

.captcha-q {
  flex-shrink: 0;
  width: 92px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 11px 10px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--panel-strong);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
  font-size: 14px;
  letter-spacing: 0.06em;
}

.message {
  font-size: 10px;
  margin: 2px 0 12px;
}

.message.error {
  color: var(--danger);
}

.message.ok {
  color: var(--accent);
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

.hint {
  margin-top: 20px;
  font-size: 10px;
  color: var(--text-dim);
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
    padding: 88px 0 48px;
  }
}
</style>
