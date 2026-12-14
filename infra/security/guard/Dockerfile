FROM node:22-alpine

WORKDIR /app
COPY index.mjs ./
RUN mkdir -p /var/log/sysaplus /blocklist && chown -R node:node /app /var/log/sysaplus /blocklist

USER node

# Sin red ni socket: solo lee el log y escribe la blocklist compartida.
CMD ["node", "index.mjs"]
