import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue()],

  resolve: {
    alias: {
      // themes 包的 exports 只声明了 *.css 模式，Vite 6 的解析器不会命中；
      // 指向包目录后按文件路径直接解析（字体/CSS 子导入仍由 Vite 处理）。
      '@astryx-vue/themes': fileURLToPath(new URL('./node_modules/@astryx-vue/themes', import.meta.url)),
    },
  },

  build: {
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/@astryx-vue/')) return 'astryx'
          if (id.includes('/node_modules/vue/') || id.includes('/node_modules/@vue/')) return 'vue'
          return undefined
        },
      },
    },
  },

  server: {
    port: 5173,
    // 开发模式下前端跑在 5173，/api 请求代理到本地 Express 服务（server/index.ts，8787 端口）。
    // 这样浏览器始终同源访问，无需处理 CORS。
    proxy: {
      '/api': {
        target: 'http://localhost:8787',
        changeOrigin: false,
      },
    },
  },
})