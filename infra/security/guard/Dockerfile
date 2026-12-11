FROM node:22-alpine

WORKDIR /app
COPY index.mjs ./

# Sin red ni socket: solo lee el log y escribe la blocklist compartida.
CMD ["node", "index.mjs"]
