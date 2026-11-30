FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY app app
COPY lib lib
COPY public public
COPY tsconfig.json next.config.ts ./
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build -- --webpack && npm prune --omit=dev

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=node:node /app /app
RUN mkdir -p /app/.data /var/lib/loop && chown node:node /app/.data /var/lib/loop
COPY --chown=node:node docs/evidence/testnet-deployment.json /app/.data/testnet.json
USER node
EXPOSE 3000
CMD ["npm","run","start","--","--hostname","0.0.0.0"]
