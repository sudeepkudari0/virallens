FROM docker.io/oven/bun:1-alpine AS builder
WORKDIR /app

COPY package.json bun.lock* ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN bun install

COPY apps/api apps/api
RUN bun run --cwd apps/api build

FROM docker.io/oven/bun:1-alpine
WORKDIR /app
ENV NODE_ENV=production

COPY package.json bun.lock* ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN bun install --production

COPY --from=builder /app/apps/api/src ./apps/api/src
COPY --from=builder /app/apps/api/dist ./apps/api/dist

RUN mkdir -p /app/storage/uploads
EXPOSE 4000
CMD ["bun", "run", "apps/api/src/index.ts"]
