# The xorrpad brain. Build from the repo root: docker build -f apps/pad-cloud/Dockerfile .
# No wallet, signing key, fill token or badge token goes in this image or its env: ANTHROPIC_API_KEY, DEEPGRAM_API_KEY,
# COINGECKO_API_KEY (read-only, Analyst) and XORR_BRAIN_TOKENS (one bearer per desk).
FROM node:24-alpine
WORKDIR /app
COPY apps/pad-cloud/package.json ./package.json
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY desk/main ./desk/main
COPY apps/pad-cloud/server.mjs apps/pad-cloud/intents.mjs apps/pad-cloud/wav.mjs ./apps/pad-cloud/
# The public page (served at /). The [c] glob keeps the build working before public/ exists.
COPY apps/pad-cloud/publi[c] ./apps/pad-cloud/public/
RUN mkdir -p /data/desk && chown -R node:node /data
USER node
ENV NODE_ENV=production PORT=8080 XORR_BRAIN_DATA=/data/brain XORR_USER_DATA=/data/desk XOR_LIVE_URL=http://xor-live:8080 COINGECKO_PLAN=pro
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:8080/health >/dev/null || exit 1
CMD ["node", "apps/pad-cloud/server.mjs"]
