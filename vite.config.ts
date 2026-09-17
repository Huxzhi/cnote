import { defineConfig } from 'vite'
import { offlinePlugin } from './scripts/offlinePlugin.ts'

export default defineConfig({
  plugins: [offlinePlugin()],
  build: {
    rolldownOptions: {
      output: {
        // 稳定拆分高复用依赖，降低主入口解析成本并改善长期缓存命中率。
        manualChunks(id) {
          if (
            /\/node_modules\/@codemirror\/(state|view|language|commands|autocomplete|search|lint|lang-markdown)\//.test(id) ||
            id.includes('/node_modules/codemirror/')
          )
            return 'editor'
          if (id.includes('/node_modules/react/') || id.includes('/node_modules/react-dom/'))
            return 'react'
          if (id.includes('/node_modules/lucide/')) return 'icons'
        },
      },
    },
  },
})
