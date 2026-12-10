FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY *.js painel.html ./
# Named volumes copy this ownership on first use, so the node user can write the saved sensors (KAN-113).
RUN mkdir -p /data && chown node:node /data
USER node
CMD ["node", "index.js"]
