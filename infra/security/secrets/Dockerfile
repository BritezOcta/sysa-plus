FROM node:22-alpine

WORKDIR /app
COPY index.mjs ./
RUN mkdir -p /secrets /var/log/sysaplus && chown -R node:node /app /secrets /var/log/sysaplus

USER node

CMD ["node", "index.mjs"]
