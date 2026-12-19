<script setup>
import logoCut from '../assets/img/logo-cut.png'
import { PILOT_URL, QQ_GROUP_URL, DOCS_URL } from '../config'

const year = new Date().getFullYear()
</script>

<template>
  <footer class="footer">
    <div class="container footer-inner">
      <div class="brand">
        <img class="brand-logo" :src="logoCut" alt="Flycleard logo" />
        <div>
          <p class="brand-name">Flycleard·FCE模拟飞行平台</p>
          <p class="brand-note">云端之上，从这里出发</p>
        </div>
      </div>

      <nav class="links">
        <a href="#top">首页</a>
        <a :href="QQ_GROUP_URL" target="_blank" rel="noopener noreferrer">官方群聊</a>
        <a :href="DOCS_URL" target="_blank" rel="noopener noreferrer">文档站</a>
        <a :href="PILOT_URL">进入飞控</a>
      </nav>
    </div>

    <div class="container legal">
      <p>© {{ year }} Flycleard·FCE模拟飞行平台 · 保留所有权利</p>
    </div>
  </footer>
</template>

<style scoped>
.footer {
  background: var(--navy-900);
  border-top: 1px solid var(--line);
  padding: clamp(32px, 5vw, 56px) 0 28px;
}

.container {
  width: min(1080px, calc(100% - clamp(32px, 8vw, 96px)));
  margin: 0 auto;
}

.footer-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  flex-wrap: wrap;
}

.brand {
  display: flex;
  align-items: center;
  gap: 16px;
}

.brand-logo {
  height: 40px;
  width: auto;
}

.brand-name {
  font-size: 15.5px;
  font-weight: 600;
}

.brand-note {
  font-size: 12.5px;
  color: var(--text-dim);
}

.links {
  display: flex;
  gap: 24px;
}

.links a {
  font-size: 13.5px;
  color: var(--text-dim);
  transition: color 0.2s;
}

.links a:hover {
  color: var(--text);
}

.legal {
  margin-top: 28px;
  padding-top: 18px;
  border-top: 1px solid var(--line);
}

.legal p {
  font-size: 12.5px;
  color: var(--text-dim);
  text-align: center;
}
</style>
