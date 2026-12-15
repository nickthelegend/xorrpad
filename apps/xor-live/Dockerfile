# Build from the repo root: docker build -f apps/xor-live/Dockerfile .
FROM node:24-alpine
WORKDIR /app
# The desk's main/ folder (2 MB of .mjs and JSON, no Electron): the long-tail scout, and the backtest engine with its
# venue modules for fees. Their npm dependencies are pinned in apps/xor-live/package.json.
COPY apps/xor-live/package.json ./package.json
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY desk/main ./desk/main
COPY apps/xor-live/agent.mjs apps/xor-live/server.mjs apps/xor-live/handoff.mjs apps/xor-live/backtests.mjs ./apps/xor-live/
COPY apps/xor-live/public ./apps/xor-live/public
RUN mkdir -p /data/desk && chown -R node:node /data
USER node
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data XORR_USER_DATA=/data/desk COINGECKO_PLAN=pro
EXPOSE 8080
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/api/health >/dev/null || exit 1
CMD ["node", "apps/xor-live/server.mjs"]
