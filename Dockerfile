FROM node:20-alpine AS build
RUN apk add --no-cache openssl
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
RUN npx prisma generate
RUN npm run build

# Imagem final: leva node_modules COMPLETO (inclui o CLI do Prisma e o tsx), porque
# o comando de subida roda `prisma migrate deploy` (e, no MS-A, o seed).
FROM node:20-alpine
RUN apk add --no-cache openssl
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
EXPOSE 3002
CMD ["node", "dist/main.js"]
