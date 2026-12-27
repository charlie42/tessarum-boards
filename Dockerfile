FROM node:22-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json yarn.lock ./
RUN yarn install --frozen-lockfile
COPY . .
RUN yarn build && yarn install --production --frozen-lockfile

FROM node:22-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends fontconfig fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
RUN groupadd -g 1001 boards && useradd -u 1001 -g 1001 -m boards
ENV NODE_ENV=production
ENV HF_CACHE_DIR=/app/data/hf-cache
COPY --from=build /app/package.json /app/yarn.lock ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server ./dist-server
RUN mkdir -p /app/data/hf-cache /app/log && chown -R 1001:1001 /app/data /app/log
USER 1001:1001
EXPOSE 3100
CMD ["node", "dist-server/index.js"]
