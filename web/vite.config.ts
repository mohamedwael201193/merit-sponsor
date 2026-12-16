import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: '/merit-sponsor/',
  plugins: [react()],
  server: { fs: { allow: ['..'] } },
  test: { environment: 'node' },
});
