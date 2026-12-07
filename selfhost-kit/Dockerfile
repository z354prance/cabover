FROM node:22-alpine
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data NODE_NO_WARNINGS=1 PUID=1000 PGID=1000
RUN apk add --no-cache su-exec
WORKDIR /app
COPY package.json entrypoint.sh ./
COPY src ./src
COPY public ./public
COPY brand ./brand
RUN chmod +x /app/entrypoint.sh && mkdir -p /data
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/api/health >/dev/null || exit 1
ENTRYPOINT ["/app/entrypoint.sh"]
