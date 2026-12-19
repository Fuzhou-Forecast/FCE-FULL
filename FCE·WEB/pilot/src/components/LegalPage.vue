<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import logoCut from '../assets/img/logo-cut.png'
import ThemeToggle from './ThemeToggle.vue'
import { PLATFORM_FULL_NAME } from '../config'
import { getToken } from '../api'
import { renderMarkdown } from '../utils/markdown'
import termsMd from '../legal/terms.md?raw'
import privacyMd from '../legal/privacy.md?raw'

// 站内协议页：#/legal/terms = 用户协议，#/legal/privacy = 隐私政策。
// 文案与文档站（docs.flycleard.cn）是同一份：构建时由 scripts/legal-sync.mjs 从文档站源码同步到 src/legal/。
// 渲染前已整体转义（utils/markdown.js），正文里的 HTML 不会被执行。
const DOCS = {
  terms: { html: renderMarkdown(termsMd) },
  privacy: { html: renderMarkdown(privacyMd) },
}
// 登录页点协议链接时留下的来路标记（见 LoginPage.vue）：进入时读一次就清掉，之后浏览器前进/后退再来按“不是从登录页进来”算
const FROM_KEY = 'flycleard:legal-from'
let fromLogin = false

function docKey() {
  return window.location.hash.replace(/^#/, '').split('?')[0] === '/legal/privacy' ? 'privacy' : 'terms'
}

// 当前显示哪一份（terms / privacy）。只存键名：ref 包住对象后取出来的是代理，不能拿对象做 === 比较
const key = ref(docKey())
const html = computed(() => DOCS[key.value].html)

function toTop() {
  window.scrollTo({ top: 0, behavior: 'instant' })
}

// 切换两份协议：站内替换地址，不新增历史记录，浏览器的“后退”仍然回到来路
// （Ctrl/⌘/中键点击不拦截，交给浏览器在新标签页打开）
function onTab(e, next) {
  if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return
  e.preventDefault()
  if (key.value === next) return
  window.history.replaceState(null, '', `#/legal/${next}`)
  key.value = next
  toTop()
}

// 浏览器前进/后退，或地址栏直接改 hash
function onHashChange() {
  const next = docKey()
  if (key.value !== next) {
    key.value = next
    toTop()
  }
}

// 返回来路：从登录页进来的回登录页；否则已登录回仪表盘、未登录回登录页
function goBack() {
  window.location.hash = !fromLogin && getToken() ? '#/dashboard' : '#/login'
}

onMounted(() => {
  try {
    fromLogin = sessionStorage.getItem(FROM_KEY) === 'login'
    sessionStorage.removeItem(FROM_KEY)
  } catch {
    /* sessionStorage 不可用时按“不是从登录页进来”处理 */
  }
  window.addEventListener('hashchange', onHashChange)
  toTop()
})

onBeforeUnmount(() => window.removeEventListener('hashchange', onHashChange))
</script>

<template>
  <div class="legal-page">
    <header class="topbar">
      <a class="brand" href="/">
        <img class="brand-logo" :src="logoCut" alt="Flycleard logo" />
        <span class="brand-name">{{ PLATFORM_FULL_NAME }}</span>
      </a>
      <div class="top-actions">
        <ThemeToggle />
        <button class="back" type="button" @click="goBack">
          <svg class="back-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M14.5 5.5 8 12l6.5 6.5" />
          </svg>
          返回
        </button>
      </div>
    </header>

    <main class="doc-card">
      <nav class="tabs">
        <a class="tab" :class="{ active: key === 'terms' }" href="#/legal/terms" @click="onTab($event, 'terms')">用户协议</a>
        <a class="tab" :class="{ active: key === 'privacy' }" href="#/legal/privacy" @click="onTab($event, 'privacy')">隐私政策</a>
      </nav>
      <article class="doc" v-html="html"></article>
    </main>
  </div>
</template>

<style scoped>
.legal-page {
  min-height: 100svh;
  padding: 0 20px 72px;
}

/* 顶栏：品牌在左，主题切换 + 返回在右；阅读长文时吸顶 */
.topbar {
  position: sticky;
  top: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 64px;
  margin: 0 -20px;
  padding: 0 clamp(20px, 4vw, 48px);
  background: var(--topbar-bg);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  border-bottom: 1px solid var(--line);
}

.brand {
  display: flex;
  align-items: center;
  gap: 12px;
}

.brand-logo {
  height: 30px;
  width: auto;
}

.brand-name {
  font-size: 17px;
  font-weight: 600;
  color: var(--text);
}

.top-actions {
  display: flex;
  align-items: center;
  gap: 12px;
}

.back {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 34px;
  padding: 0 12px 0 8px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel);
  color: var(--text);
  font-size: 13px;
  transition: border-color 0.2s;
}

.back:hover {
  border-color: var(--text-dim);
}

.back-icon {
  width: 16px;
  height: 16px;
}

.doc-card {
  width: min(860px, 100%);
  margin: 40px auto 0;
  padding: 0 clamp(20px, 4.5vw, 48px) 48px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--card-bg);
}

.tabs {
  display: flex;
  gap: 8px;
  border-bottom: 1px solid var(--line);
}

.tab {
  padding: 20px 14px 14px;
  margin-bottom: -1px;
  border-bottom: 2px solid transparent;
  font-size: 14px;
  color: var(--text-dim);
  transition: color 0.2s, border-color 0.2s;
}

.tab:hover {
  color: var(--text);
}

.tab.active {
  color: var(--text);
  font-weight: 600;
  border-bottom-color: var(--text);
}

/* 正文：Markdown 渲染结果（v-html），需要 :deep 才能作用到 */
.doc {
  padding-top: 32px;
  font-size: 14.5px;
  line-height: 1.9;
  color: var(--text);
  word-break: break-word;
}

.doc :deep(h1) {
  margin: 0 0 20px;
  font-size: 23px;
  font-weight: 700;
  line-height: 1.45;
}

.doc :deep(h2) {
  margin: 36px 0 14px;
  padding-left: 12px;
  border-left: 2px solid var(--text);
  font-size: 17px;
  font-weight: 600;
  line-height: 1.5;
}

.doc :deep(h3) {
  margin: 24px 0 10px;
  font-size: 15px;
  font-weight: 600;
}

.doc :deep(p) {
  margin: 0 0 12px;
}

.doc :deep(strong) {
  font-weight: 600;
}

.doc :deep(blockquote) {
  margin: 0 0 22px;
  padding: 12px 18px;
  border-left: 2px solid var(--text-dim);
  background: var(--hover);
  color: var(--text-dim);
  font-size: 13.5px;
}

.doc :deep(blockquote p:last-child) {
  margin-bottom: 0;
}

.doc :deep(ul),
.doc :deep(ol) {
  margin: 0 0 16px;
  padding-left: 24px;
}

.doc :deep(li) {
  margin: 7px 0;
  padding-left: 4px;
}

.doc :deep(li > ul),
.doc :deep(li > ol) {
  margin: 6px 0 2px;
}

.doc :deep(table) {
  width: 100%;
  margin: 6px 0 20px;
  border-collapse: collapse;
  font-size: 13.5px;
  line-height: 1.7;
}

.doc :deep(th),
.doc :deep(td) {
  padding: 9px 12px;
  border: 1px solid var(--line);
  text-align: left;
  vertical-align: top;
}

.doc :deep(th) {
  font-weight: 600;
  background: var(--hover);
  white-space: nowrap;
}

.doc :deep(a) {
  color: var(--accent);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.doc :deep(code) {
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--hover);
  font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', monospace;
  font-size: 0.9em;
}

.doc :deep(pre) {
  margin: 0 0 16px;
  padding: 14px 16px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--hover);
  overflow-x: auto;
}

.doc :deep(pre code) {
  padding: 0;
  background: none;
  font-size: 13px;
  line-height: 1.7;
}

.doc :deep(hr) {
  margin: 28px 0;
  border: 0;
  border-top: 1px solid var(--line);
}

.doc :deep(img) {
  border-radius: 8px;
}

@media (max-width: 600px) {
  .legal-page {
    padding: 0 12px 48px;
  }

  .topbar {
    margin: 0 -12px;
    padding: 0 12px;
  }

  .doc-card {
    margin-top: 16px;
    padding: 0 18px 32px;
  }

  .doc {
    font-size: 14px;
  }

  .doc :deep(h1) {
    font-size: 20px;
  }
}
</style>
