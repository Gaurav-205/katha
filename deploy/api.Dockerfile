# API for staging/production (Render). Runs the TypeScript sources with tsx, like local dev.
FROM node:24-bookworm-slim
WORKDIR /app
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile --filter @storybook/api... --filter storybook
ENV NODE_ENV=production
# The app files belong to root, so a break-in cannot rewrite them.
USER node
EXPOSE 8787
CMD ["node_modules/.bin/tsx", "apps/api/src/index.ts"]
