# The game server and the site in one process.
#   docker build -t geogames . && docker run -p 8787:8787 geogames
FROM node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build \
 && npx esbuild server/index.ts --bundle --platform=node --format=esm --packages=external --outfile=out/index.js

FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8787
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist dist
COPY --from=build /app/out/index.js server/index.js
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- "http://127.0.0.1:$PORT/health" || exit 1
CMD ["node", "server/index.js"]
