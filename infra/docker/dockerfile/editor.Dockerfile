# The editor, built and served as static files. The build context is the
# repository's root:
#
#   docker compose -f infra/docker/compose.yaml --profile built up --build editor
#
# It serves files and nothing else: the proxy in front of it terminates TLS and
# sets the security headers.

FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .

# webpack writes these into the bundle, so they are public and hold no secret.
# REGISTRY_USERNAME and REGISTRY_PASSWORD are left out on purpose: the registry
# is read anonymously, and a credential here would be readable by every visitor.
ARG REGISTRY_URL=https://registry.biochef.app
ARG BIOCHEF_CATALOG_PACKAGE=biochef-plugins-index
ENV REGISTRY_URL=${REGISTRY_URL} \
    BIOCHEF_CATALOG_PACKAGE=${BIOCHEF_CATALOG_PACKAGE}
RUN npm run build

FROM caddy:2-alpine
COPY infra/docker/config/editor/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/dist /srv
# Not root, and on a port that does not need it.
USER 10001:10001
ENV XDG_CONFIG_HOME=/tmp XDG_DATA_HOME=/tmp
EXPOSE 8080
