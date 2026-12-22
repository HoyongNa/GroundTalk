import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

export default defineConfig({
  plugins: [tailwindcss(), svelte()],
  resolve: {
    alias: {
      '@pkgs': path.resolve(__dirname, '../packages'),
    },
  },
  build: {
    outDir: path.resolve(__dirname, '../dist_ui'),
    emptyOutDir: true,
    sourcemap: false,
  },
});
