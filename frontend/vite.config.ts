import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

export default defineConfig({
  base: './',
  plugins: [tailwindcss(), svelte()],
  resolve: {
    alias: {
      '@pkgs': path.resolve(__dirname, '../packages'),
      'jsqr': path.resolve(__dirname, 'node_modules/jsqr/dist/jsQR.js'),
    },
  },
  build: {
    outDir: path.resolve(__dirname, '../dist_ui'),
    emptyOutDir: true,
    sourcemap: false,
  },
});
