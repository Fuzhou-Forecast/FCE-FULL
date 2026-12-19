<script setup>
import { onMounted } from 'vue'
import logoCut from '../assets/img/logo-cut.png'
import { PLATFORM_FULL_NAME, SITE_URL } from '../config'
import { fetchMe, getToken } from '../api'

// 已登录（token 有效）的访问者直接进仪表盘，不再经过封面
onMounted(async () => {
  if (!getToken()) return
  const r = await fetchMe()
  if (r.ok) window.location.hash = '#/dashboard'
})

function goLogin() {
  window.location.hash = '#/login'
}
function goRegister() {
  window.location.hash = '#/register'
}
</script>

<template>
  <div class="cover">
    <!-- 左上角返回主站 -->
    <a class="back" :href="SITE_URL">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="M15 6l-6 6 6 6" />
      </svg>
      <span>返回官网</span>
    </a>

    <div class="center">
      <img class="logo" :src="logoCut" alt="Flycleard logo" />
      <h1 class="name">{{ PLATFORM_FULL_NAME }}·FCE</h1>
      <p class="tag">云端之上，从这里出发</p>

      <div class="btns">
        <button class="btn primary" type="button" @click="goLogin">登 录</button>
        <button class="btn ghost" type="button" @click="goRegister">注 册</button>
      </div>

      <p class="hint">
        <a class="link" href="#/login">已有账号？直接登录</a>
        <span class="sep">·</span>
        <a class="link" href="#/forgot">忘记密码？</a>
      </p>
    </div>
  </div>
</template>

<style scoped>
.cover {
  position: relative;
  min-height: 100svh;
  background: var(--navy-900, #06080f);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

/* 左上角返回按钮：直角矩形 */
.back {
  position: absolute;
  top: 24px;
  left: clamp(16px, 3vw, 40px);
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 14px;
  border: 1px solid var(--line);
  color: var(--text-dim);
  font-size: 13px;
  transition: color 0.2s, border-color 0.2s;
}

.back svg {
  width: 16px;
  height: 16px;
}

.back:hover {
  color: var(--text);
  border-color: var(--text-dim);
}

.center {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 0 24px;
}

.logo {
  height: 72px;
  width: auto;
}

.name {
  margin-top: 18px;
  font-size: 30px;
  font-weight: 700;
  letter-spacing: 0.06em;
}

.tag {
  margin-top: 10px;
  font-size: 14px;
  color: var(--text-dim);
  letter-spacing: 0.2em;
}

.btns {
  margin-top: 44px;
  display: flex;
  gap: 20px;
}

/* 直角按钮（守则：不用圆角） */
.btn {
  min-width: 168px;
  padding: 14px 34px;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.3em;
  border: 1px solid transparent;
  transition: background 0.2s, color 0.2s, border-color 0.2s;
}

.btn.primary {
  background: var(--accent);
  color: var(--on-accent);
}

.btn.primary:hover {
  background: var(--accent-strong);
}

.btn.ghost {
  background: transparent;
  color: var(--text);
  border-color: var(--line);
}

.btn.ghost:hover {
  border-color: var(--text-dim);
}

.hint {
  margin-top: 26px;
  font-size: 12.5px;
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
</style>
