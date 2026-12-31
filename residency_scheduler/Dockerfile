FROM node:24-alpine
WORKDIR /app
COPY calendar.js server.js store.js model.js bundle.js ./
COPY web ./web
CMD ["node", "server.js"]
