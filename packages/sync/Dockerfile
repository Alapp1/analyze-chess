# The website, accounts and sync in one server, with Litestream backups. Built from the repository
# root (see fly.toml). Needs .data/web-puzzles.db: run `bun run web-puzzles` first.
FROM oven/bun:1.4.5-slim AS manifests
WORKDIR /app
COPY package.json bun.lock ./
COPY packages/core/package.json packages/core/
COPY packages/server/package.json packages/server/
COPY packages/sync/package.json packages/sync/
COPY packages/web/package.json packages/web/

# The web app, built here so a deploy never ships an old one.
FROM manifests AS web
RUN bun install --frozen-lockfile
COPY tsconfig.base.json ./
COPY packages/core packages/core
COPY packages/web packages/web
RUN bun run build

FROM manifests
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*

ADD --checksum=sha256:c6bf22d41d4d33a1b7bdcab72babba74f412d20b3404ac4079dd32902c914cb6 \
  https://github.com/benbjohnson/litestream/releases/download/v0.5.21/litestream-0.5.21-linux-x86_64.tar.gz /tmp/litestream.tar.gz
RUN tar -xzf /tmp/litestream.tar.gz -C /usr/local/bin litestream && rm /tmp/litestream.tar.gz

ENV NODE_ENV=production
RUN bun install --frozen-lockfile --production --filter @app/sync

COPY tsconfig.base.json ./
COPY .data/web-puzzles.db /app/puzzles.db
COPY packages/core packages/core
COPY packages/server packages/server
COPY packages/sync packages/sync
COPY --from=web /app/packages/web/dist packages/web/dist

CMD ["packages/sync/start.sh"]
