FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
COPY apps/api/package.json ./apps/api/
COPY packages/shared/package.json ./packages/shared/

FROM deps AS development
RUN npm install
COPY . .
RUN npm run build -w @vpi/shared
EXPOSE 3000
CMD ["npm", "run", "dev", "-w", "@vpi/api"]

FROM deps AS build
RUN npm ci
COPY . .
RUN npm run build -w @vpi/shared && npm run build -w @vpi/api

FROM node:22-alpine AS production
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json* ./
COPY apps/api/package.json ./apps/api/
COPY packages/shared/package.json ./packages/shared/
RUN npm ci --omit=dev
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/apps/api/src/db/migrations ./apps/api/dist/db/migrations
USER node
EXPOSE 3000
CMD ["node", "apps/api/dist/main.js"]
