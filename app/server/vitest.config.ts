import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globals: false,
    // Integration suites share a live PostgreSQL + Redis instance (e.g., ota:v1:search:ver).
    fileParallelism: false,
    include: ['tests/**/*.test.ts'],
  },
});
