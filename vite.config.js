import { defineConfig } from 'vite';

// base 設為相對路徑，部署到 GitHub Pages 的子路徑（/taipei-day-trip/）或任何靜態主機都能正常載入
export default defineConfig({
  base: './',
  build: { target: 'es2020' },
});
