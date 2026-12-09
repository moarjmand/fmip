import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts'],
    root: import.meta.dirname,
    // The read cache (T-2065, D-503) is off for the specs: the http specs
    // write a row and read the page again at once, which a kept answer
    // would hide. The cache's own specs turn it on explicitly.
    env: { API_READ_CACHE: 'off' },
  },
  plugins: [
    // Vitest transforms with esbuild, which supports `experimentalDecorators`
    // but never emits `emitDecoratorMetadata`. Without that metadata Nest's
    // dependency injection cannot resolve constructor parameters, so tests that
    // build a real module would fail where production code works. SWC emits it.
    swc.vite({ module: { type: 'es6' } }),
  ],
});
