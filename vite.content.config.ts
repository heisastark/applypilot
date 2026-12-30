import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  publicDir: false,
  build: {
    outDir: 'dist/content',
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2022',
    lib: {
      entry: resolve(__dirname, 'src/content/linkedin.ts'),
      name: 'ApplyPilotContent',
      formats: ['iife'],
      fileName: () => 'linkedin.js',
    },
    rollupOptions: {
      output: {
        extend: true,
      },
    },
  },
});
