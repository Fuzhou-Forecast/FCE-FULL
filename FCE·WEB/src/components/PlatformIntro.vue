<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'

// 介绍文案为初稿，待平台方确认后调整
const features = [
  {
    key: 'fly',
    title: '多人在线飞行',
    desc: '与来自各地的飞行爱好者同场飞行，在机场看见彼此起降，感受热闹真实的在线飞行氛围。',
  },
  {
    key: 'route',
    title: '航路规划',
    desc: '选择起飞和到达机场，自动帮你算好飞行航路与距离，轻松完成一次完整的旅行。',
  },
  {
    key: 'atc',
    title: '空中交通管制',
    desc: '专业管制团队在线值守，从推出、起飞到落地全程为你引导，飞行更有序、更真实。',
  },
]

/* 滚动进入视口时的弹出动画 */
const rootEl = ref(null)
const revealed = ref(false)
let observer = null

onMounted(() => {
  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        revealed.value = true
        observer.disconnect()
        observer = null
      }
    },
    { threshold: 0.15 },
  )
  observer.observe(rootEl.value)
})

onBeforeUnmount(() => {
  if (observer) observer.disconnect()
})
</script>

<template>
  <section ref="rootEl" class="intro">
    <div class="container">
      <h2 class="heading reveal" :class="{ visible: revealed }">关于 Flycleard·FCE</h2>
      <p class="lead reveal delay-1" :class="{ visible: revealed }">
        Flycleard·FCE模拟飞行平台是一个面向所有模拟飞行爱好者的在线飞行社区。在这里，你可以与大家一起在线飞行，体验从推出开车、起飞巡航到落地滑入的真实飞行流程。无论你是刚接触模拟飞行的新手，还是经验丰富的老机长，都能找到属于自己的飞行乐趣。
      </p>

      <div class="cards">
        <article
          v-for="(f, i) in features"
          :key="f.key"
          class="card reveal"
          :class="{ visible: revealed, [`delay-${i + 2}`]: true }"
        >
          <div class="icon">
            <svg v-if="f.key === 'fly'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 3 3.6 10.2c-.5.2-.4.9.1 1l6 1.5 1.5 6c.1.5.8.6 1 .1L21 3Z" />
              <path d="M10 12.6 21 3" />
            </svg>
            <svg v-else-if="f.key === 'route'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="5" cy="19" r="2" />
              <circle cx="19" cy="5" r="2" />
              <path d="M6.8 17.5C10 14 10 10 13.2 7.5" stroke-dasharray="2.4 2.6" />
              <path d="M7 19h6a4 4 0 0 0 4-4v-3" stroke-dasharray="2.4 2.6" />
            </svg>
            <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 21v-6" />
              <path d="M7.5 21h9" />
              <path d="M12 15 6.5 8.5a7 7 0 0 1 11 0L12 15Z" />
              <path d="M9.5 11.5h5" />
            </svg>
          </div>
          <h3 class="card-title">{{ f.title }}</h3>
          <p class="card-desc">{{ f.desc }}</p>
        </article>
      </div>
    </div>
  </section>

  <section class="join">
    <div class="container join-inner">
      <h2 class="heading reveal" :class="{ visible: revealed }">如何加入我们</h2>
      <p class="join-text reveal delay-1" :class="{ visible: revealed }">
        只需要一台电脑和一款模拟飞行软件，就能加入我们的在线飞行世界。具体的加入方式和新手教程，将在平台正式上线时公布，敬请期待。
      </p>
    </div>
  </section>
</template>

<style scoped>
.intro {
  padding: clamp(64px, 10vw, 120px) 0 clamp(48px, 7vw, 96px);
  background: var(--navy-950);
}

.container {
  width: min(1080px, calc(100% - clamp(32px, 8vw, 96px)));
  margin: 0 auto;
}

.heading {
  font-size: clamp(22px, 3vw, 30px);
  font-weight: 700;
  letter-spacing: 0.06em;
  margin-bottom: 18px;
}

.lead {
  color: var(--text-dim);
  font-size: clamp(14.5px, 1.6vw, 16.5px);
  max-width: 820px;
}

.cards {
  margin-top: clamp(36px, 5vw, 64px);
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 20px;
}

.card {
  border: 1px solid var(--line);
  border-radius: 14px;
  padding: 28px 24px;
  background: var(--card-bg);
  transition:
    border-color 0.25s,
    transform 0.25s;
}

.card:hover {
  border-color: rgba(46, 168, 255, 0.45);
  transform: translateY(-3px);
}

.icon {
  width: 44px;
  height: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--line);
  border-radius: 10px;
  color: var(--accent);
  margin-bottom: 16px;
}

.icon svg {
  width: 22px;
  height: 22px;
}

.card-title {
  font-size: 17px;
  font-weight: 600;
  margin-bottom: 8px;
}

.card-desc {
  font-size: 14px;
  color: var(--text-dim);
}

.join {
  padding: clamp(48px, 7vw, 96px) 0 clamp(72px, 10vw, 128px);
  background: var(--navy-900);
}

.join-inner {
  text-align: center;
}

.join-text {
  color: var(--text-dim);
  font-size: clamp(14.5px, 1.6vw, 16.5px);
  max-width: 640px;
  margin: 0 auto;
}

/* 弹出动画：进入视口后自下而上弹出，卡片依次错开 */
.reveal {
  opacity: 0;
  transform: translateY(36px) scale(0.94);
  transition:
    opacity 0.65s ease,
    transform 0.65s cubic-bezier(0.22, 1.2, 0.36, 1);
}

.reveal.visible {
  opacity: 1;
  transform: none;
}

.delay-1 {
  transition-delay: 0.12s;
}

.delay-2 {
  transition-delay: 0.24s;
}

.delay-3 {
  transition-delay: 0.36s;
}

.delay-4 {
  transition-delay: 0.48s;
}

@media (max-width: 860px) {
  .cards {
    grid-template-columns: 1fr;
  }
}
</style>
