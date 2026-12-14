# Build: docker compose build (context is the repository root).
FROM node:24.22.3-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
# The optional WhatsApp connector patches its library after install, so its script is needed before npm ci.
COPY connectors/whatsapp/package.json connectors/whatsapp/
COPY connectors/whatsapp/scripts connectors/whatsapp/scripts
RUN npm ci --no-audit --no-fund
# Again by hand: should npm ever skip the postinstall, the build fails here instead of shipping an unpatched library.
RUN node connectors/whatsapp/scripts/patch-lib.mjs
COPY shared shared
COPY server server
COPY connectors connectors
COPY web web
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:24.22.3-slim
ENV NODE_ENV=production
# ffmpeg/ffprobe (Debian package) let the WhatsApp connector send voice notes and video dimensions.
# For the components installed from the app into /data (v0.9): libgomp1 for llama-server's CPU build, libdbus-1-3 and
# ca-certificates for the iCloud bridge binary, xz-utils for tar to unpack .tar.xz.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libgomp1 libdbus-1-3 ca-certificates xz-utils && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/shared/package.json shared/
COPY --from=build /app/shared/dist shared/dist
COPY --from=build /app/server/package.json server/
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/connectors/whatsapp/package.json connectors/whatsapp/
COPY --from=build /app/connectors/whatsapp/dist connectors/whatsapp/dist
COPY connectors/whatsapp/README.md connectors/whatsapp/LICENSE connectors/whatsapp/
COPY --from=build /app/web/dist web/dist
COPY LICENSE THIRD_PARTY_LICENSES.md ./
# Files stay owned by root and read-only for the process; only /data (a volume) is writable.
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/v1/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server/dist/main.js"]
