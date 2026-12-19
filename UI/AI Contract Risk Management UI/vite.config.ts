import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react-swc';
import { resolve } from 'node:path';

export default defineConfig({
  plugins: [react()],
  build: {
    target: 'es2022',
    outDir: 'build',
    rollupOptions: {
      // The app plus three static pages that search engines can read without JavaScript.
      input: {
        main: resolve(__dirname, 'index.html'),
        faq: resolve(__dirname, 'faq.html'),
        council: resolve(__dirname, 'how-the-council-works.html'),
        terms: resolve(__dirname, 'terms.html'),
      },
    },
  },
  server: {
    port: 3000,
    // The design tokens live in docs/brand at the repo root.
    fs: { allow: [resolve(__dirname, '../..')] },
  },
});
