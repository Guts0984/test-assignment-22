# Build context is the repository root.
FROM node:24-bookworm-slim AS build
WORKDIR /repo
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --filter @kitty/api...
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @kitty/shared build && pnpm --filter @kitty/api build

FROM node:24-bookworm-slim
WORKDIR /repo
ENV NODE_ENV=production
COPY --from=build /repo /repo
WORKDIR /repo/apps/api
USER node
CMD ["node", "dist/main.js"]
