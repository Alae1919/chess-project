FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production DB_PATH=/data/double-voie.db TZ=Europe/Paris
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && mkdir /data && chown node:node /data
COPY server.js instagram.user.js ./
COPY public ./public
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:3000/health || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
