import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts'],
    // The frame specs draw hundreds of frames to markup, and in the worker's
    // image they share one capped core with the golden frames' browser.
    testTimeout: 120_000,
  },
});
