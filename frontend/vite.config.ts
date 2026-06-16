import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 42024,
    proxy: {
      '/api': {
        target: 'http://localhost:42025',
        changeOrigin: true,
      },
    },
  },
});
