FROM oven/bun:1.3-alpine
WORKDIR /srv
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY src ./src
COPY public ./public
ENV PORT=8790
EXPOSE 8790
USER bun
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:8790/health || exit 1
CMD ["bun", "src/server.ts"]
