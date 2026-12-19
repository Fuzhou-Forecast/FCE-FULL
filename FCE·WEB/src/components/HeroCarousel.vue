<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'

import imgCockpit from '../assets/img/cockpit-night.png'

// 首站只保留第一张背景图；其余图片移交 pilot 登录页使用
const slides = [{ src: imgCockpit, alt: '夜间巡航驾驶舱' }]

const INTERVAL = 5000
const current = ref(0)
let timer = null

function go(i) {
  current.value = (i + slides.length) % slides.length
  restart()
}
function next() {
  go(current.value + 1)
}
function prev() {
  go(current.value - 1)
}

function restart() {
  stop()
  timer = setInterval(() => {
    current.value = (current.value + 1) % slides.length
  }, INTERVAL)
}
function stop() {
  if (timer) clearInterval(timer)
  timer = null
}

/* 鼠标/触摸滑动切换 */
let startX = null
function onPointerDown(e) {
  startX = e.clientX
}
function onPointerUp(e) {
  if (startX === null) return
  const dx = e.clientX - startX
  if (Math.abs(dx) > 60) dx > 0 ? prev() : next()
  startX = null
}

onMounted(restart)
onBeforeUnmount(stop)
</script>

<template>
  <section
    id="top"
    class="hero"
    @mouseenter="stop"
    @mouseleave="restart"
    @pointerdown.passive="onPointerDown"
    @pointerup.passive="onPointerUp"
  >
    <div
      v-for="(s, i) in slides"
      :key="s.src"
      class="slide"
      :class="{ active: i === current }"
      :style="{ backgroundImage: `url(${s.src})` }"
      role="img"
      :aria-label="s.alt"
    />

    <div class="shade" />

    <div class="content">
      <h1 class="title">Flycleard·FCE模拟飞行平台</h1>
      <p class="tagline">云端之上，从这里出发</p>
    </div>

    <template v-if="slides.length > 1">
      <button class="arrow left" type="button" aria-label="上一张" @click="prev">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <path d="M14.5 5.5 8 12l6.5 6.5" />
        </svg>
      </button>
      <button class="arrow right" type="button" aria-label="下一张" @click="next">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <path d="M9.5 5.5 16 12l-6.5 6.5" />
        </svg>
      </button>

      <div class="dots">
        <button
          v-for="(s, i) in slides"
          :key="s.src"
          type="button"
          class="dot"
          :class="{ active: i === current }"
          :aria-label="`切换到第 ${i + 1} 张`"
          @click="go(i)"
        />
      </div>
    </template>
  </section>
</template>

<style scoped>
.hero {
  position: relative;
  height: 100svh;
  min-height: 480px;
  overflow: hidden;
  touch-action: pan-y;
}

.slide {
  position: absolute;
  inset: 0;
  background-size: cover;
  background-position: center;
  opacity: 0;
  transform: scale(1.04);
  transition:
    opacity 1.2s ease,
    transform 6.5s linear;
  will-change: opacity, transform;
}

.slide.active {
  opacity: 1;
  transform: scale(1);
}

.shade {
  position: absolute;
  inset: 0;
  background: var(--shade);
}

.content {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 18px;
  text-align: center;
  padding: 0 24px;
}

.title {
  font-size: clamp(26px, 4.6vw, 44px);
  font-weight: 700;
  letter-spacing: 0.04em;
  text-shadow: 0 2px 18px rgba(0, 0, 0, 0.5);
}

.tagline {
  font-size: clamp(14px, 1.8vw, 17px);
  color: var(--text-dim);
  letter-spacing: 0.12em;
}

.arrow {
  position: absolute;
  top: 50%;
  translate: 0 -50%;
  z-index: 5;
  width: 46px;
  height: 46px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  color: var(--text-dim);
  background: rgba(6, 18, 36, 0.35);
  opacity: 0;
  transition:
    opacity 0.25s,
    color 0.25s,
    background 0.25s;
}

.hero:hover .arrow {
  opacity: 1;
}

.arrow:hover {
  color: var(--text);
  background: var(--topbar-bg);
}

.arrow.left {
  left: clamp(8px, 2.5vw, 28px);
}

.arrow.right {
  right: clamp(8px, 2.5vw, 28px);
}

.arrow svg {
  width: 22px;
  height: 22px;
}

.dots {
  position: absolute;
  bottom: 22px;
  left: 50%;
  translate: -50% 0;
  z-index: 5;
  display: flex;
  gap: 10px;
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.28);
  transition:
    background 0.25s,
    transform 0.25s;
}

.dot.active {
  background: var(--accent);
  transform: scale(1.25);
}

@media (hover: none) {
  .arrow {
    opacity: 1;
  }
}
</style>
