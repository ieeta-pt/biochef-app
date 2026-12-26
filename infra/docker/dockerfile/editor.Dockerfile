# The editor, built and served as static files. The build context is the
# repository's root:
#
#   docker compose -f infra/docker/compose.yaml --profile built up --build editor
#
# It serves the files, and the settings.json the page asks for when it opens,
# made from the variables below, so one image serves every place. The proxy in
# front of it terminates TLS and sets the security headers.

FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM caddy:2-alpine
COPY infra/docker/config/editor/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/dist /srv
# Not root, and on a port that does not need it.
USER 10001:10001
ENV XDG_CONFIG_HOME=/tmp XDG_DATA_HOME=/tmp
# What settings.json says. An empty one counts as missing: without the registry
# the page says so, and without the four of the studies there is no sign in and
# no studies.
ENV REGISTRY_URL=https://registry.biochef.app \
    BIOCHEF_CATALOG_PACKAGE=biochef-plugins-index \
    SITE_LIST_REGISTRY_URL= \
    SITE_LIST_PUBLIC_KEY= \
    STUDIES_URL= \
    COORDINATOR_URL= \
    LS_LOGIN_ISSUER= \
    BIOCHEF_EDITOR_CLIENT_ID=
EXPOSE 8080
