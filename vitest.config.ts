import { defineConfig } from 'vitest/config';

// Unit tests live in tests/; the Playwright browser tests in e2e/ run separately via `npm run e2e`.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
  },
});
