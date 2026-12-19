<script setup>
import { ref } from 'vue'
import logoCut from '../assets/img/logo-cut.png'
import ThemeToggle from './ThemeToggle.vue'
import { PILOT_URL, QQ_GROUP_URL, DOCS_URL } from '../config'

const menuOpen = ref(false)
</script>

<template>
  <header class="topbar">
    <a class="brand" href="#top">
      <img class="brand-logo" :src="logoCut" alt="Flycleard logo" />
      <span class="brand-name">Flycleard·FCE<span class="brand-sub">模拟飞行平台</span></span>
    </a>

    <nav class="nav" :class="{ open: menuOpen }">
      <a class="nav-link" href="#top" @click="menuOpen = false">首页</a>
      <a
        class="nav-link"
        :href="QQ_GROUP_URL"
        target="_blank"
        rel="noopener noreferrer"
        @click="menuOpen = false"
      >官方群聊</a>
      <a class="nav-link" :href="DOCS_URL" target="_blank" rel="noopener noreferrer" @click="menuOpen = false">文档站</a>
      <a class="nav-link" :href="PILOT_URL" @click="menuOpen = false">进入飞控</a>
      <ThemeToggle class="nav-theme" />
    </nav>

    <button class="menu-toggle" type="button" aria-label="菜单" @click="menuOpen = !menuOpen">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
        <path v-if="!menuOpen" d="M4 7h16M4 12h16M4 17h16" />
        <path v-else d="M6 6l12 12M18 6L6 18" />
      </svg>
    </button>
  </header>
</template>

<style scoped>
.topbar {
  position: fixed;
  inset: 0 0 auto 0;
  z-index: 50;
  height: var(--topbar-h);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 clamp(16px, 4vw, 48px);
  background: var(--topbar-bg);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  border-bottom: 1px solid var(--line);
}

.brand {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.brand-logo {
  height: 34px;
  width: auto;
}

.brand-name {
  font-size: 17px;
  font-weight: 600;
  letter-spacing: 0.02em;
  white-space: nowrap;
}

.brand-sub {
  margin-left: 8px;
  font-size: 13px;
  font-weight: 400;
  color: var(--text-dim);
}

.nav {
  display: flex;
  align-items: center;
  gap: clamp(16px, 3vw, 36px);
}

.nav-link {
  font-size: 14.5px;
  color: var(--text-dim);
  transition: color 0.2s;
}

.nav-link:hover {
  color: var(--text);
}

.menu-toggle {
  display: none;
  width: 40px;
  height: 40px;
  align-items: center;
  justify-content: center;
}

.menu-toggle svg {
  width: 24px;
  height: 24px;
}

@media (max-width: 760px) {
  .brand-sub {
    display: none;
  }

  .menu-toggle {
    display: flex;
  }

  .nav {
    position: absolute;
    top: var(--topbar-h);
    left: 0;
    right: 0;
    flex-direction: column;
    align-items: stretch;
    padding: 12px clamp(16px, 4vw, 48px) 20px;
    gap: 14px;
    background: rgba(6, 18, 36, 0.92);
    backdrop-filter: blur(14px);
    border-bottom: 1px solid var(--line);
    display: none;
  }

  .nav.open {
    display: flex;
  }
}
</style>
