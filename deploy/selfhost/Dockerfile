# Relay dan PWA untuk dijalankan sendiri (docs/self-host.md). Konteks build = akar repo.
FROM node:22-alpine AS base
WORKDIR /app
RUN corepack enable
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
COPY . .
RUN pnpm install --frozen-lockfile

# Relay dijalankan sama seperti di staging (tsx), dengan pengguna biasa.
FROM base AS relay
ENV NODE_ENV=production
USER node
WORKDIR /app/packages/server
CMD ["node", "--import", "tsx", "src/main.ts"]

FROM base AS web-build
RUN pnpm --filter @agentmon/web build

# Caddy: melayani PWA, meneruskan /relay/* ke relay, dan mengurus sertifikat HTTPS sendiri.
FROM caddy:2-alpine AS web
COPY --from=web-build /app/packages/web/dist /srv
COPY deploy/selfhost/Caddyfile /etc/caddy/Caddyfile
