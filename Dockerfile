FROM node:24-alpine
# openssl creates the self-signed certificate on first start; ffmpeg converts
# video only for browsers that cannot decode H.265
RUN apk add --no-cache openssl ffmpeg
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY packages/server/package.json packages/server/
RUN npm ci
COPY packages packages
RUN npm run build && npm prune --omit=dev && mkdir /data && chown node:node /data
USER node
ENV CAMAPP_DATA=/data
EXPOSE 8080
CMD ["node", "packages/server/src/server.ts"]
