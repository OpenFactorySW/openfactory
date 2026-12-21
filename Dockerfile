# syntax=docker/dockerfile:1
# Imagen completa de OpenFactory: API /api/v2, app de administración (/admin), launchpad (/launchpad)
# y todos los motores de script (V8js, Node.js, TypeScript, PHP, Python, Go y Rust).
#
#   docker build -t openfactory:full .
#
# Imágenes base (se pueden cambiar con --build-arg, por ejemplo para usar un espejo):
ARG NODE_IMAGE=node:22-bookworm-slim
ARG GO_IMAGE=golang:1-bookworm
ARG RUST_IMAGE=rust:1-slim-bookworm

# Compiladores de Go y Rust, copiados de sus imágenes oficiales.
FROM ${GO_IMAGE} AS go
FROM ${RUST_IMAGE} AS rust

# ---------------------------------------------------------------- build
FROM ${NODE_IMAGE} AS build
WORKDIR /app
# Herramientas para compilar módulos nativos cuando no hay binario precompilado.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
  && rm -rf /var/lib/apt/lists/*
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile \
  && pnpm --filter @openfactory/admin build
# Driver de IBM DB2 e Informix (ibm_db descarga el IBM Data Server Driver). IBM solo lo publica para
# Linux x86_64, así que en ARM (Mac con Apple Silicon, Graviton) se omite. WITH_IBM_DB=false lo quita siempre.
ARG WITH_IBM_DB=auto
RUN if [ "$WITH_IBM_DB" = "true" ] || { [ "$WITH_IBM_DB" = "auto" ] && [ "$(uname -m)" = "x86_64" ]; }; then \
      pnpm --filter @openfactory/sqldb add ibm_db --allow-build=ibm_db; \
    else echo "ibm_db omitido ($(uname -m))"; fi
# Lo que no hace falta en producción.
RUN rm -rf apps/e2e packages/contract-tests/snapshots apps/admin/node_modules/.vite

# ---------------------------------------------------------------- runtime
FROM ${NODE_IMAGE}
# php y python3: scripts PHP y Python. gcc y libc6-dev: enlazador que usa cargo (Rust).
# tini: init para que los procesos de los scripts no queden zombis.
RUN apt-get update && apt-get install -y --no-install-recommends \
      php-cli php-curl php-mbstring python3 gcc libc6-dev ca-certificates tini \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /data && chown node:node /data

# Go y Rust (cargo y rustc). CARGO_HOME queda escribible por el usuario node para el registro de crates.
COPY --from=go /usr/local/go /usr/local/go
COPY --from=rust --chown=node:node /usr/local/cargo /usr/local/cargo
COPY --from=rust --chown=node:node /usr/local/rustup /usr/local/rustup
ENV GOPATH=/home/node/go \
    GOTOOLCHAIN=local \
    CARGO_HOME=/usr/local/cargo \
    RUSTUP_HOME=/usr/local/rustup \
    PATH=/usr/local/go/bin:/usr/local/cargo/bin:$PATH

WORKDIR /app
COPY --from=build --chown=node:node /app /app

USER node
# Deja serde_json (el crate que usan los scripts Rust) en el registro local, para que la primera
# compilación no tenga que descargarlo; con CARGO_NET_OFFLINE=true (abajo) los scripts Rust compilan sin internet.
RUN mkdir -p /tmp/warm/src && cd /tmp/warm \
  && printf '[package]\nname = "warm"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\nserde_json = "1"\n' > Cargo.toml \
  && echo 'fn main() {}' > src/main.rs \
  && cargo fetch --quiet && cd / && rm -rf /tmp/warm

# Todo lo que cambia (bases SQLite, archivos, logs, caché, scripts compilados) queda en /data.
# El correo local usa SMTP (MAIL_HOST, MAIL_PORT...): la imagen no trae sendmail.
ENV NODE_ENV=production \
    PORT=8080 \
    HOST=0.0.0.0 \
    DB_CONNECTION=sqlite \
    DB_DATABASE=/data/databases/openfactory.sqlite \
    DF_SQLITE_STORAGE=/data/databases \
    DF_MANAGED_STORAGE_PATH=/data/storage \
    DF_SCRIPTING_STORAGE=/data/scripting \
    DF_SCRIPT_CACHE=/data/script-cache \
    MAIL_DRIVER=smtp \
    CARGO_NET_OFFLINE=true
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/status').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--", "/app/docker/entrypoint.sh"]
