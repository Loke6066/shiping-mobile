import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

function mobileHtmlTransform(): Plugin {
  return {
    name: 'shiping-mobile-html',
    transformIndexHtml(html) {
      const mobileCsp =
        "default-src 'self' https://localhost capacitor://localhost; " +
        "script-src 'self'; " +
        "style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: blob: https:; " +
        "media-src 'self' data: blob:; " +
        "font-src 'self' data:; " +
        "connect-src 'self' https: http: ws: wss:; " +
        "object-src 'none'; base-uri 'self'"
      const viewport =
        '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />'
      return html.replace(
        /<meta\s+http-equiv="Content-Security-Policy"[^>]*>/i,
        `${viewport}\n    <meta http-equiv="Content-Security-Policy" content="${mobileCsp}" />`
      )
    }
  }
}

export default defineConfig({
  root: resolve('src/renderer'),
  base: './',
  resolve: {
    alias: {
      '@renderer': resolve('src/renderer/src'),
      '@': resolve('src/renderer/src')
    }
  },
  build: {
    outDir: resolve('dist-mobile'),
    emptyOutDir: true,
    rollupOptions: {
      input: resolve('src/renderer/index.html')
    }
  },
  plugins: [react(), tailwindcss(), mobileHtmlTransform()]
})
