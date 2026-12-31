# The health check of alto-os.com (health.mjs): Node, Chromium and Playwright, as the repo has it.
FROM node:26-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends chromium ca-certificates && rm -rf /var/lib/apt/lists/*
RUN npm install --prefix /health --ignore-scripts --no-audit --no-fund playwright-core@1.66.1
COPY health.mjs browser.mjs /health/
USER node
CMD ["node", "/health/health.mjs"]
