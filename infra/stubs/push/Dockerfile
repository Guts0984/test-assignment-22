# Build context is the repository root.
FROM node:24-bookworm-slim
WORKDIR /app
RUN npm install --no-save --no-audit --no-fund zod@4.6.7
COPY infra/stubs/push/package.json ./
COPY infra/stubs/push/src ./src
USER node
CMD ["node", "src/main.ts"]
