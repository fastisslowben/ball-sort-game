import { defineConfig, type Plugin } from 'vite';

/**
 * The build is emitted as a classic (non-module) IIFE script with relative asset
 * paths so that dist/index.html also works when opened directly from disk
 * (file://) — fully offline, no server required.
 */
function classicScript(): Plugin {
  return {
    name: 'classic-script',
    enforce: 'post',
    transformIndexHtml(html) {
      return html
        .replace(/<script type="module" crossorigin/g, '<script defer')
        .replace(/ crossorigin/g, '');
    },
  };
}

export default defineConfig({
  base: './',
  build: {
    target: 'es2020',
    modulePreload: false,
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: { format: 'iife', inlineDynamicImports: true },
    },
  },
  plugins: [classicScript()],
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
} as any);
