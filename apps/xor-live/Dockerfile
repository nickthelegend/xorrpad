# Build from the repo root: docker build -f apps/xor-live/Dockerfile .
FROM node:24-alpine
WORKDIR /app
COPY apps/longtail-demo/package.json ./package.json
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY desk/main/longtail ./desk/main/longtail
COPY desk/main/llm.mjs desk/main/spoken.mjs desk/main/localfork.mjs ./desk/main/
COPY apps/xor-live/agent.mjs apps/xor-live/server.mjs ./apps/xor-live/
COPY apps/xor-live/public ./apps/xor-live/public
RUN mkdir -p /data && chown node:node /data
USER node
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data COINGECKO_PLAN=pro
EXPOSE 8080
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/api/health >/dev/null || exit 1
CMD ["node", "apps/xor-live/server.mjs"]
