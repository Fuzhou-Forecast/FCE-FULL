<script setup>
import { ref } from 'vue'
import { getTheme, toggleTheme } from '../theme'

const theme = ref(getTheme())
const isDark = ref(theme.value === 'dark')

function onToggle() {
  const next = toggleTheme()
  theme.value = next
  isDark.value = next === 'dark'
}
</script>

<template>
  <button
    class="theme-toggle"
    type="button"
    :title="isDark ? '切换到白昼模式' : '切换到黑夜模式'"
    :aria-label="isDark ? '切换到白昼模式' : '切换到黑夜模式'"
    @click="onToggle"
  >
    <!-- 太阳（白昼模式显示） -->
    <svg v-if="!isDark" class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4" />
    </svg>
    <!-- 月亮（黑夜模式显示） -->
    <svg v-else class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="M20.4 13.2A8.5 8.5 0 0 1 10.8 3.6a8.5 8.5 0 1 0 9.6 9.6Z" />
    </svg>
  </button>
</template>

<style scoped>
.theme-toggle {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 8px;
  border: 1px solid var(--line);
  color: var(--text);
  background: var(--panel);
  transition: background 0.2s, border-color 0.2s;
}

.theme-toggle:hover {
  border-color: var(--text-dim);
}

.icon {
  width: 18px;
  height: 18px;
}
</style>
