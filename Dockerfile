# syntax=docker/dockerfile:1
# Imagen de OpenFactory: API /api/v2, app de administración (/admin) y launchpad (/launchpad).
ARG NODE_IMAGE=mirror.gcr.io/library/node:22-bookworm-slim

FROM ${NODE_IMAGE} AS build
WORKDIR /app
# Herramientas para compilar módulos nativos (better-sqlite3) si no hay binario precompilado.
ARG BUILD_TOOLS="python3 make g++"
RUN if [ -n "$BUILD_TOOLS" ]; then apt-get update && apt-get install -y --no-install-recommends $BUILD_TOOLS \
  && rm -rf /var/lib/apt/lists/*; fi
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile \
  && pnpm --filter @openfactory/admin build \
  && rm -rf apps/e2e packages/contract-tests/snapshots

FROM ${NODE_IMAGE}
# Intérpretes para los scripts de eventos en PHP y Python (déjalo vacío para una imagen más chica).
ARG SCRIPT_RUNTIMES="php-cli python3"
RUN if [ -n "$SCRIPT_RUNTIMES" ]; then apt-get update && apt-get install -y --no-install-recommends $SCRIPT_RUNTIMES \
  && rm -rf /var/lib/apt/lists/*; fi \
  && mkdir -p /data && chown node:node /data
WORKDIR /app
COPY --from=build --chown=node:node /app /app
ENV NODE_ENV=production \
    PORT=8080 \
    HOST=0.0.0.0 \
    DB_CONNECTION=sqlite \
    DB_DATABASE=/data/databases/openfactory.sqlite \
    DF_SQLITE_STORAGE=/data/databases \
    DF_MANAGED_STORAGE_PATH=/data/storage \
    DF_SCRIPTING_STORAGE=/data/scripting
USER node
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/status').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Usa `docker run --init` (o `init: true` en compose) para que los procesos de scripts no queden zombis.
ENTRYPOINT ["/app/docker/entrypoint.sh"]
