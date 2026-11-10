# Mineirão: site + cardápio + painel + API num container só (Node 22, Hono).
# docker build -t mineirao . && docker run --env-file .env -p 8788:8788 mineirao
FROM node:22-alpine
# deploy/prod-2/publica.sh limpa versões velhas só com este rótulo (não encosta em imagem de outro projeto)
LABEL projeto=mineirao

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY api ./api
COPY public ./public

USER node
EXPOSE 8788
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT:-8788}/api/saude || exit 1

CMD ["node", "api/server.js"]
