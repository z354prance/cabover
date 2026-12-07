FROM node:22-alpine
LABEL org.opencontainers.image.source="https://github.com/z354prance/cabover" \
      org.opencontainers.image.description="Cabover: bookkeeping for owner-operators" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data NODE_NO_WARNINGS=1 PUID=1000 PGID=1000
RUN apk add --no-cache su-exec
WORKDIR /app
COPY package.json entrypoint.sh ./
COPY src ./src
COPY public ./public
COPY brand ./brand
# The single-business package customers can download (Settings, Self-host package).
COPY selfhost-kit ./selfhost-kit
COPY LICENSE ./
RUN chmod +x /app/entrypoint.sh && mkdir -p /data
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/api/health >/dev/null || exit 1
ENTRYPOINT ["/app/entrypoint.sh"]
