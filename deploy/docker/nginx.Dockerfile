# MaskLens Nginx Reverse Proxy (Non-Root TLS Termination + Frontend/Backend Proxy)
FROM nginxinc/nginx-unprivileged:1.27-alpine

USER root
RUN apk add --no-cache openssl && \
    mkdir -p /etc/nginx/certs && chown -R 101:101 /etc/nginx/certs

COPY masklens.conf /etc/nginx/conf.d/default.conf
RUN printf '#!/bin/sh\nset -e\nif [ ! -f /etc/nginx/certs/masklens.crt ] || [ ! -f /etc/nginx/certs/masklens.key ]; then\n  echo "[MaskLens] Generating local self-signed TLS certificate for https://localhost (demo only)..."\n  openssl req -x509 -nodes -days 365 -newkey rsa:2048 \\\n    -keyout /etc/nginx/certs/masklens.key -out /etc/nginx/certs/masklens.crt \\\n    -subj "/C=IN/O=MaskLens Local Demo/CN=localhost" \\\n    -addext "subjectAltName=DNS:localhost,IP:127.0.0.1"\n  chmod 600 /etc/nginx/certs/masklens.key\n  chmod 644 /etc/nginx/certs/masklens.crt\nfi\n' > /docker-entrypoint.d/05-init-local-tls.sh && \
    chmod +x /docker-entrypoint.d/05-init-local-tls.sh

USER 101
EXPOSE 8080 8443

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=5 \
  CMD wget -q --no-check-certificate -O /dev/null https://127.0.0.1:8443/api/health || exit 1

CMD ["nginx", "-g", "daemon off;"]
