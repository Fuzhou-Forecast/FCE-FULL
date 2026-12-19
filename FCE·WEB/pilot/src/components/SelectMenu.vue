<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'

/* 自绘下拉选择（替代原生 select） */
const props = defineProps({
  modelValue: { type: [Number, String], default: null },
  options: { type: Array, default: () => [] }, // [{ id, label }]
  placeholder: { type: String, default: '请选择' },
})
const emit = defineEmits(['update:modelValue'])

const open = ref(false)
const root = ref(null)

const selected = computed(() => props.options.find((o) => o.id === props.modelValue))

function choose(opt) {
  emit('update:modelValue', opt.id)
  open.value = false
}

function onDocClick(e) {
  if (root.value && !root.value.contains(e.target)) open.value = false
}

import { onMounted } from 'vue'
onMounted(() => document.addEventListener('click', onDocClick))
onBeforeUnmount(() => document.removeEventListener('click', onDocClick))
</script>

<template>
  <div ref="root" class="sel">
    <button class="sel-btn" type="button" @click="open = !open">
      <span>{{ selected?.label || placeholder }}</span>
      <svg class="sel-arrow" :class="{ open }" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
        <path d="m8 10 4 4 4-4" />
      </svg>
    </button>
    <div v-if="open" class="sel-panel">
      <button
        v-for="o in options"
        :key="o.id"
        class="sel-opt"
        :class="{ active: o.id === modelValue }"
        type="button"
        @click="choose(o)"
      >
        {{ o.label }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.sel {
  position: relative;
}

.sel-btn {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--input-bg);
  color: var(--text);
  font-size: 13.5px;
  transition: border-color 0.2s;
}

.sel-btn:hover {
  border-color: var(--text-dim);
}

.sel-arrow {
  width: 15px;
  height: 15px;
  color: var(--text-dim);
  transition: transform 0.2s;
}

.sel-arrow.open {
  transform: rotate(180deg);
}

.sel-panel {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  right: 0;
  z-index: 50;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--bg-soft);
  box-shadow: 0 12px 32px var(--shadow);
  overflow: hidden;
  max-height: 240px;
  overflow-y: auto;
}

.sel-opt {
  width: 100%;
  text-align: left;
  padding: 9px 14px;
  font-size: 13.5px;
  color: var(--text);
  transition: background 0.15s;
}

.sel-opt:hover {
  background: var(--hover);
}

.sel-opt.active {
  background: var(--hover);
  color: var(--text);
  font-weight: 600;
}
</style>
