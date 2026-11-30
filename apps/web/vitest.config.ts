import { defineConfig } from 'vitest/config';

// Только чистые модули src/lib — без сканирования .next и без пулов
// воркеров: дефолтный многопоточный запуск на этой машине упирается в память.
export default defineConfig({
  test: {
    include: ['src/lib/**/*.test.ts'],
    environment: 'node',
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
  },
});
