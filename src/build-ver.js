/* global __BUILD_VER__ */
// 构建版本号（= public/sw.js 里 CACHE 常量的 biga-static-vN）。
// 由 vite.config.js 的 buildVerPlugin 在构建时注入；dev 下没有该全局，退回 'dev'。
export const BUILD_VER = typeof __BUILD_VER__ !== 'undefined' ? __BUILD_VER__ : 'dev';
