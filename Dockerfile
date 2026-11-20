# Parapet engine, agent and merchant in one image. Build context is the repository root.
#   docker build -t parapet:local .
# Settings come from environment variable names, see engine/.env.example. No secret is baked into the image.

FROM node:22-slim AS deps
WORKDIR /app
# The SDK is a local package the engine installs as a copy, so it must be present before npm ci runs.
COPY sdk/package.json sdk/package-lock.json sdk/
COPY sdk/src sdk/src
COPY engine/package.json engine/package-lock.json engine/.npmrc engine/
RUN cd engine && npm ci --omit=dev

FROM node:22-slim
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    ENGINE_PORT=8787 \
    MERCHANT_PORT=8788 \
    ENGINE_STATE_FILE=/data/engine-state.json \
    MERCHANT_STATE_FILE=/data/merchant-state.json \
    PROOF_DIR=/data/proof
WORKDIR /app
COPY --from=deps /app/engine/node_modules engine/node_modules
COPY engine/package.json engine/
COPY engine/src engine/src
COPY agent/src agent/src
COPY merchant/src merchant/src
COPY config config
RUN mkdir /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 8787 8788
# GET /api/health answers 200 with status "ok" or "degraded". Only a dead process fails this check.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||process.env.ENGINE_PORT)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "engine/src/server.js"]
