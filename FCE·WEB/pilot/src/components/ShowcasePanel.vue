<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'

import imgGate from '../assets/img/okair-gate.png'
import imgApproach from '../assets/img/approach.png'
import imgWindow from '../assets/img/window-wing.png'
import imgWing from '../assets/img/wing-taxi.png'
import imgSigns from '../assets/img/airport-signs.png'
import imgDusk from '../assets/img/airport-dusk.png'
import imgCity from '../assets/img/city-aerial.png'

// 登录页右半边的轮换图片：原首站第 2-5 张 + 平台提供 3 张
const slides = [
  { src: imgGate, alt: '停机坪过夜航班' },
  { src: imgApproach, alt: '夜间进近' },
  { src: imgWindow, alt: '舷窗外景' },
  { src: imgWing, alt: '滑行中的机翼' },
  { src: imgSigns, alt: '机场航站楼指示牌' },
  { src: imgDusk, alt: '大兴机场黄昏航拍' },
  { src: imgCity, alt: '城市航拍' },
]

const INTERVAL = 5000
const current = ref(0)
let timer = null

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

onMounted(restart)
onBeforeUnmount(stop)
</script>

<template>
  <aside class="showcase">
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
  </aside>
</template>

<style scoped>
.showcase {
  position: absolute;
  inset: 0;
  overflow: hidden;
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
</style>
