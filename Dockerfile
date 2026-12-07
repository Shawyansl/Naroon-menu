ARG NODE_IMAGE=node:22-bookworm-slim
FROM ${NODE_IMAGE} AS dependencies
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci

FROM dependencies AS tooling
COPY tsconfig.json ./
COPY src ./src
COPY scripts/migrate.ts scripts/seed.ts ./scripts/
COPY db/migrations ./db/migrations
USER node
CMD ["sh", "-c", "node --import tsx scripts/migrate.ts && node --import tsx scripts/seed.ts"]

FROM dependencies AS builder
ENV BUILD_STANDALONE=true
COPY . .
RUN npm run build

FROM ${NODE_IMAGE} AS web
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    UPLOAD_DIR=/app/data/uploads
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
COPY --from=builder --chown=node:node /app/public ./public
RUN mkdir -p /app/data/uploads /app/.next/cache && chown -R node:node /app/data /app/.next/cache
USER node
EXPOSE 3000
CMD ["node", "server.js"]
