// Ant Design Vue 按需构建配置：只输出工作台需要的组件，Vue 继续使用全局构建。
import { defineConfig } from 'vite';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
  },
  build: {
    outDir: 'vendor',
    emptyOutDir: false,
    target: 'chrome120',
    minify: 'oxc',
    lib: {
      entry: fileURLToPath(new URL('./scripts/antd-entry.mjs', import.meta.url)),
      name: 'MiAntdVendor',
      formats: ['iife'],
      fileName: () => 'antd-vendor.js',
    },
    rollupOptions: {
      external: ['vue'],
      output: {
        globals: { vue: 'Vue' },
      },
    },
  },
});
