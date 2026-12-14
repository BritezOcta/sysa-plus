FROM node:22-alpine

WORKDIR /app
COPY index.mjs ./
RUN mkdir -p /alerts && chown -R node:node /app /alerts

USER node

CMD ["node", "index.mjs"]
