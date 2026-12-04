import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import fs from 'node:fs';

// ★ [BUILD-VER 2026-12-04 用户报障「手机上永远是旧版、分不清跑的是哪一版」]
//   把 public/sw.js 的缓存版本号（CACHE = 'biga-static-vN'）注入到：
//     · 页面标题（静态 HTML，无需 JS —— 旧 index.html 被缓存时，标题就停在被缓存的版本）；
//     · 页头徽标（运行时可见，用户不用打开控制台就能读出来告诉我）。
//   ⇒ 以后「版本是多少」这个问题，看一眼页面就有客观答案。
function buildVerPlugin() {
  let ver = 'dev';
  try {
    const sw = fs.readFileSync(new URL('./public/sw.js', import.meta.url), 'utf8');
    // ⚠️ 只认 `CACHE = 'biga-static-vN'` 这个常量：文件注释里还提到旧的 `biga-static-v1`，
    //   用宽松正则会把版本读成 v1（实际踩过）。
    const m = sw.match(/CACHE\s*=\s*['"]biga-static-v(\d+)['"]/);
    if (m) ver = 'v' + m[1];
  } catch (e) { /* 读不到就 dev */ }
  return {
    name: 'inject-build-ver',
    config: () => ({ define: { __BUILD_VER__: JSON.stringify(ver) } }),
    transformIndexHtml: (html) => html.replace(/__BUILD_VER__/g, ver)
  };
}

export default defineConfig({
  root: '.',
  // 资源前缀必须用【相对路径】'./'，不能用绝对路径 '/vue3biga/'：
  //   · 项目页 https://jialeok.github.io/vue3biga/  → index.html 在 /vue3biga/ 下，
  //     './assets/x' 解析为 /vue3biga/assets/x ✅
  //   · 自定义域名 https://stock.cc.cd/            → index.html 在站点根，
  //     './assets/x' 解析为 /assets/x ✅
  // 若写死绝对 '/vue3biga/'，在自定义域名根下会请求 https://stock.cc.cd/vue3biga/assets/x
  // → 404 → CSS/JS 全挂 → 白屏（正是 "failed to load a stylesheet from a URL" 的成因）。
  // 另：router 用的是 createWebHashHistory（URL 恒为 /#/xxx），不会出现深层路径，
  //     相对前缀没有"深层路由下解析错位"的风险。
  base: './',
  plugins: [vue(), buildVerPlugin()],
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    rollupOptions: {
      input: 'index.html',
      output: {
        manualChunks: {
          vue: ['vue', 'vue-router', 'pinia'],
          supabase: ['@supabase/supabase-js'],
          util: ['mitt']
        }
      }
    },
  },
  server: {
    port: 5173,
    open: true,
    fs: {
      allow: ['.']
    }
  }
});