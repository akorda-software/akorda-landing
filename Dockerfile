# ------------------------------------------------------------------------------
# akorda.es — Astro 7 SSR (@astrojs/node standalone) + SQLite on /data
# ------------------------------------------------------------------------------

# STAGE 1: install + build (Node runtime, Bun only as the package manager)
FROM node:24-bookworm-slim AS build
COPY --from=oven/bun:1 /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY . .
RUN node node_modules/astro/bin/astro.mjs build \
 && rm -rf node_modules \
 && bun install --frozen-lockfile --production

# STAGE 2: runtime
FROM node:24-bookworm-slim
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=80 \
    DATA_DIR=/data
WORKDIR /app

# /data is owned by the unprivileged user so a fresh named volume inherits it.
RUN mkdir -p /data && chown node:node /data
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist

COPY --from=build --chown=node:node /app/scripts/sqlite-backup.mjs /app/scripts/member.mjs ./scripts/

USER node
VOLUME ["/data"]
EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "./dist/server/entry.mjs"]
