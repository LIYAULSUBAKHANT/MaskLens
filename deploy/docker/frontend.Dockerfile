# MaskLens Frontend Production Dockerfile (Unprivileged Non-Root Nginx Static SPA)
FROM node:22-bookworm-slim AS builder

WORKDIR /app/frontend
COPY package*.json ./
RUN npm ci

COPY index.html vite.config.js ./
COPY src ./src
ARG VITE_API_BASE_URL=/api
ARG VITE_USE_MOCK_FALLBACK=false
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
ENV VITE_USE_MOCK_FALLBACK=${VITE_USE_MOCK_FALLBACK}
RUN npm run build

FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime
COPY --from=builder /app/frontend/dist /usr/share/nginx/html
RUN printf 'server {\n  listen 8080;\n  server_tokens off;\n  root /usr/share/nginx/html;\n  index index.html;\n  location / {\n    try_files $uri $uri/ /index.html;\n  }\n}\n' > /etc/nginx/conf.d/default.conf

EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/index.html || exit 1

CMD ["nginx", "-g", "daemon off;"]
