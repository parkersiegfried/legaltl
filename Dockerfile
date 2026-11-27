# syntax=docker/dockerfile:1
# legaltl in one container: the API server also serves the built web app on port 8787.
# Build and run with docker compose (see README "Running with Docker").

ARG NODE_VERSION=22.23.5

FROM node:${NODE_VERSION}-bookworm-slim AS base
# pnpm, at the version package.json pins, installed at build time so nothing downloads at run time.
ENV COREPACK_HOME=/opt/corepack \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable pnpm && corepack prepare pnpm@10.28.0 --activate && chmod -R a+rX /opt/corepack
WORKDIR /app

# Native build tools, in case better-sqlite3 has no prebuilt binary for this platform.
FROM base AS toolchain
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/

# Builds the web app (apps/web/dist).
FROM toolchain AS web-build
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter @legaltl/web build

# The server's production dependencies only (no Vite, Vitest, TypeScript, ...).
FROM toolchain AS server-deps
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --prod --filter @legaltl/server...

FROM base AS runtime
# ocrmypdf (with Tesseract) makes scanned PDFs readable (§8.3); tini reaps the extraction and
# OCR child processes and forwards signals.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ocrmypdf tini \
    && rm -rf /var/lib/apt/lists/*

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY config config
COPY packages/shared packages/shared
COPY apps/server apps/server
COPY --from=server-deps /app/node_modules node_modules
COPY --from=server-deps /app/packages/shared/node_modules packages/shared/node_modules
COPY --from=server-deps /app/apps/server/node_modules apps/server/node_modules
COPY --from=web-build /app/apps/web/dist apps/web/dist

# The SQLite database (wiki, vocabulary, audit log; never documents). Mount a volume here.
RUN mkdir data && chown node:node data

# LEGALTL_CONTAINER: listen on 0.0.0.0 inside the container. Publish the port on the host's
# 127.0.0.1 only (docker-compose.yml does), so the app stays reachable from this machine alone.
# LEGALTL_SERVE_WEB: serve apps/web/dist alongside /api.
ENV NODE_ENV=production \
    LEGALTL_CONTAINER=1 \
    LEGALTL_SERVE_WEB=1

USER node
WORKDIR /app/apps/server
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:8787/api/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "--import", "tsx", "src/index.ts"]
