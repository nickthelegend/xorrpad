# The web pad: the xorrpad's voice agent behind a drawn pad. Build from the repo root: docker build -f apps/pad-web/Dockerfile .
# No wallet, signing key, fill token or badge token goes in this image or its env: ANTHROPIC_API_KEY, DEEPGRAM_API_KEY and
# (optional, read-only) COINGECKO_API_KEY + COINGECKO_PLAN=pro.
FROM node:24-alpine
WORKDIR /app
COPY apps/pad-web/package.json ./package.json
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY desk/main ./desk/main
COPY apps/pad-web/server.mjs ./apps/pad-web/server.mjs
COPY apps/pad-web/public ./apps/pad-web/public
RUN mkdir -p /data/desk && chown -R node:node /data
USER node
ENV NODE_ENV=production PORT=8080 XORR_USER_DATA=/data/desk XOR_LIVE_URL=http://xor-live:8080
EXPOSE 8080
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/pad/api/health >/dev/null || exit 1
CMD ["node", "apps/pad-web/server.mjs"]
