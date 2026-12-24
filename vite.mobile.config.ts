import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

/**
 * The phone page. Separate from the card's config because it is served from
 * the root of the widget's own HTTP server rather than off file://, so its
 * asset paths are absolute.
 */
export default defineConfig({
  root: path.join(__dirname, 'src', 'mobile'),
  base: '/',
  publicDir: path.join(__dirname, 'src', 'mobile', 'public'),
  plugins: [react()],
  build: {
    outDir: path.join(__dirname, 'dist', 'mobile'),
    emptyOutDir: true
  }
});
