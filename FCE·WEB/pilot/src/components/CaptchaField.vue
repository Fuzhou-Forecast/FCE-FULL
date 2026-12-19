<script setup>
import { ref } from 'vue'

/* 计算题验证码：父组件通过 ref 调用 refresh() / passed() */
const a = ref(0)
const b = ref(0)
const op = ref('×')
const answer = ref('')

function refresh() {
  a.value = Math.floor(Math.random() * 9) + 1
  b.value = Math.floor(Math.random() * 9) + 1
  op.value = Math.random() < 0.5 ? '×' : '+'
  answer.value = ''
}
refresh()

function passed() {
  const expect = op.value === '×' ? a.value * b.value : a.value + b.value
  return Number(answer.value.trim()) === expect
}

defineExpose({ refresh, passed })
</script>

<template>
  <div class="field">
    <div class="captcha-head">
      <span class="field-label">验证码</span>
      <button class="refresh" type="button" @click="refresh">换一题</button>
    </div>
    <div class="captcha-row">
      <span class="captcha-q">{{ a }} {{ op }} {{ b }} =</span>
      <input v-model="answer" class="input" type="text" inputmode="numeric" placeholder="计算结果" />
    </div>
  </div>
</template>

<style scoped>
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

.input {
  flex: 1;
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

.field-label {
  display: block;
  font-size: 12px;
  color: var(--text);
  opacity: 0.85;
  margin-bottom: 6px;
}

.field {
  margin-bottom: 16px;
}
</style>
