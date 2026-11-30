FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY index.js sim.js controlo.js servidor.js painel.html ./
USER node
CMD ["node", "index.js"]
