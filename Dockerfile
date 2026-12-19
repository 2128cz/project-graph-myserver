FROM node:26-slim

RUN npm install -g pnpm@10.13.1

WORKDIR /app

COPY server/package.json server/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY server/ ./

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    API_PORT=3000 \
    COLLAB_PORT=3100 \
    DATA_DIR=/data

VOLUME /data
EXPOSE 3000 3100

CMD ["pnpm", "start"]
