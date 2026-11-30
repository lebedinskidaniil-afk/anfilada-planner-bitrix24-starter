# Многостадийная сборка планнера.
#
# Цели:
#   worker — фоновый воркер (напоминания, синхронизация, outbox)
#   web    — Next.js-приложение (появится с M5; цель заготовлена, но
#            собирать её до появления apps/web/app нельзя)
#
# Контекст сборки — корень репозитория: docker build -f infra/Dockerfile ..

FROM node:22-slim AS base
# Prisma на Debian требует openssl; tini — корректный PID 1 для graceful shutdown.
RUN apt-get update && apt-get install -y --no-install-recommends openssl tini \
  && rm -rf /var/lib/apt/lists/*
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate
WORKDIR /app

# Слой зависимостей: пересобирается только при изменении манифестов.
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json tsconfig.base.json ./
COPY apps/web/package.json apps/web/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/bitrix/package.json packages/bitrix/package.json
COPY packages/db/package.json packages/db/package.json
RUN pnpm install --frozen-lockfile

COPY packages ./packages
COPY apps ./apps
RUN pnpm db:generate

# ------------------------------------------------------------------ #
FROM base AS worker
# Конфигурация приходит из окружения (compose env_file + environment),
# поэтому main.ts запускается без dotenv-обёртки.
ENTRYPOINT ["/usr/bin/tini", "--"]
# tsx — devDependency воркера: pnpm кладёт его бинарь в node_modules пакета,
# в корневом .bin его нет.
CMD ["apps/worker/node_modules/.bin/tsx", "apps/worker/src/main.ts"]

# ------------------------------------------------------------------ #
FROM base AS web
ENV NEXT_TELEMETRY_DISABLED=1
# Сборка качает шрифты Google (next/font) — нужна сеть на этапе build.
RUN pnpm --filter @planner/web build
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["pnpm", "--filter", "@planner/web", "start"]
