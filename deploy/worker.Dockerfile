# Worker: needs FFmpeg (audio, probes) and Chromium (print PDFs). The Playwright image ships Chromium and its
# system libraries; its tag must match the playwright-core version in pnpm-lock.yaml.
FROM mcr.microsoft.com/playwright:v1.65.0-noble
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /app
RUN npm install -g pnpm@12.18.0
COPY . .
RUN pnpm install --frozen-lockfile --filter @storybook/worker... --filter storybook
ENV NODE_ENV=production
# Opens files people uploaded: never as root. The Playwright image ships this user.
USER pwuser
CMD ["node_modules/.bin/tsx", "apps/worker/src/index.ts"]
