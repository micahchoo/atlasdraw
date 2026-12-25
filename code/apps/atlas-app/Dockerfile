# syntax=docker/dockerfile:1.7
# The defaults are the app's own (src/config/app-config.ts). For a network
# with no way out: VITE_ALLOW_REMOTE_BASEMAPS=false and an empty
# VITE_GEOCODER_ENDPOINT.
ARG VITE_ALLOW_REMOTE_BASEMAPS=true
ARG VITE_GEOCODER_ENDPOINT=https://photon.komoot.io
# Extra origins the page may connect to (tile layers on other servers),
# space-separated. See src/lib/contentSecurityPolicy.ts.
ARG VITE_CSP_CONNECT_SRC=

# --- build stage ---
# Build from the repo root:  docker build -f code/apps/atlas-app/Dockerfile .
# Yarn 4 installs against the whole workspace graph, so copy all of code/
# (trimmed by /.dockerignore).
# The build stage runs on the builder's own platform: its output is static
# files, so a multi-platform build needs no emulated Node.
FROM --platform=$BUILDPLATFORM node:22-bookworm-slim AS build
RUN corepack enable
WORKDIR /repo/code
COPY code/ ./
RUN yarn install --immutable
ARG VITE_ALLOW_REMOTE_BASEMAPS
ARG VITE_GEOCODER_ENDPOINT
ARG VITE_CSP_CONNECT_SRC
ENV VITE_ALLOW_REMOTE_BASEMAPS=$VITE_ALLOW_REMOTE_BASEMAPS
ENV VITE_GEOCODER_ENDPOINT=$VITE_GEOCODER_ENDPOINT
ENV VITE_CSP_CONNECT_SRC=$VITE_CSP_CONNECT_SRC
RUN yarn workspace @atlasdraw/atlas-app build

# --- runtime stage ---
# nginx-unprivileged runs as uid 101 and listens on 3000 without root.
FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime
COPY --from=build /repo/code/apps/atlas-app/dist /usr/share/nginx/html
# Serving policy (SPA fallback + cache classes) lives in a real conf file, not
# a printf: the Cache-Control values are reviewable and greppable there. It is
# a template: the entrypoint writes EMBED_FRAME_ANCESTORS into it, and only
# that variable (NGINX_ENVSUBST_FILTER), so nginx's own $variables stay.
COPY code/apps/atlas-app/nginx.conf /etc/nginx/templates/default.conf.template
ENV EMBED_FRAME_ANCESTORS="*"
ENV NGINX_ENVSUBST_FILTER=EMBED_FRAME_ANCESTORS
EXPOSE 3000
