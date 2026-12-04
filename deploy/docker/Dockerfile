# Nexhub: imagem opcional (contracts/cli.md, "Docker").
# Build a partir da raiz do repositório:
#   docker build -f deploy/docker/Dockerfile -t nexhub .
# Configuração por variáveis de ambiente equivalentes ao .env (contracts/config.md).

FROM node:26-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && node scripts/licenses.mjs dist/LICENSES

FROM node:26-slim
ENV NODE_ENV=production \
    NEXHUB_DATA_DIR=/data \
    NEXHUB_HOST=0.0.0.0 \
    NEXHUB_PORT=8020
WORKDIR /app
COPY --from=build /src/dist ./dist
# usuário sem privilégios da imagem oficial (uid 1000)
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8020
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "const s=process.env.NEXHUB_TRANSPORT==='https'?'https':'http';process.env.NODE_TLS_REJECT_UNAUTHORIZED='0';fetch(s+'://127.0.0.1:'+process.env.NEXHUB_PORT+'/api/v1/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENTRYPOINT ["node", "/app/dist/server.mjs"]
