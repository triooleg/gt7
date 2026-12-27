FROM node:24-alpine
RUN apk add --no-cache chromium font-noto
WORKDIR /relay
COPY package*.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY *.cjs ./
USER node
CMD ["node","runner.cjs"]
