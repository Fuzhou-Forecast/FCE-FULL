import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { legalSync } from './scripts/legal-sync.mjs'

export default defineConfig({
  // legal-sync 要排在 vue 之前：先把文档站的《用户协议》《隐私政策》同步进 src/legal/
  plugins: [legalSync(), vue()],
  server: {
    port: 5274,
    strictPort: true,
  },
})
