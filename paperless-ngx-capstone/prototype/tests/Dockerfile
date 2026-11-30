FROM mcr.microsoft.com/playwright:v1.62.1-noble

WORKDIR /workspace/prototype/tests
COPY prototype/tests/package.json prototype/tests/package-lock.json ./
RUN npm ci
COPY prototype/tests/ ./

CMD ["node", "docker-runner.mjs"]
