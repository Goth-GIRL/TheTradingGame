import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// `npm run build:release` makes one self-contained HTML file that opens
// straight from disk with a double click (no server needed).
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: mode === 'release' ? [viteSingleFile()] : [],
  publicDir: mode === 'release' ? false : 'public',
  build: mode === 'release' ? { outDir: 'release', emptyOutDir: true } : {},
}));
