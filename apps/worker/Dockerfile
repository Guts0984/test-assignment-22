# Build context is the repository root.
FROM node:24-bookworm-slim AS build
WORKDIR /repo
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/worker/package.json apps/worker/
RUN pnpm install --frozen-lockfile --filter @kitty/worker...
COPY packages/shared packages/shared
COPY apps/worker apps/worker
RUN pnpm --filter @kitty/shared build && pnpm --filter @kitty/worker build

FROM node:24-bookworm-slim
WORKDIR /repo
ENV NODE_ENV=production
COPY --from=build /repo /repo
WORKDIR /repo/apps/worker
USER node
CMD ["node", "dist/main.js"]
