FROM node:24-alpine
WORKDIR /bot
COPY package*.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY bot.cjs live.cjs test.cjs ./
USER node
RUN npm test
CMD ["node","bot.cjs"]
