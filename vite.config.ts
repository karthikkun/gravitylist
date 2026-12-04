import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const isSingleFile = process.env.SINGLEFILE === '1';

export default defineConfig({
  base: './',
  plugins: isSingleFile ? [react(), viteSingleFile()] : [react()],
  build: {
    outDir: isSingleFile ? 'dist-single' : 'dist',
    assetsInlineLimit: isSingleFile ? 100_000_000 : 4096,
  },
});
