# Cloud Run용 이미지. next build의 standalone 결과만 담는다.
FROM node:22-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-slim AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build
# 주기 동기화 작업(deploy/setup-sync.sh)이 같은 이미지에서 node dist/sync-job.cjs로 돈다
RUN npx esbuild scripts/sync-job.ts scripts/sync-upload.ts scripts/migrate.ts --bundle --platform=node --target=node22 --format=cjs --outdir=dist --out-extension:.js=.cjs

FROM node:22-slim AS run
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=8080 HOSTNAME=0.0.0.0 TZ=Asia/Seoul
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/dist ./dist
COPY --from=build /app/sql ./sql
COPY --from=build /app/manuals ./manuals
COPY --from=build /app/deploy/fingerprint.sql ./deploy/fingerprint.sql
USER node
EXPOSE 8080
CMD ["node", "server.js"]
