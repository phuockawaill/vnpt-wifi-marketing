import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  base: '/admin/',
  plugins: [react()],
  define: {
    APP_VERSION: JSON.stringify(JSON.parse(readFileSync(new URL('package.json', import.meta.url), 'utf8')).version),
    APP_DATE: JSON.stringify(new Date().toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })),
  },
  server: { proxy: { '/api': 'http://localhost:8080' } },
});
