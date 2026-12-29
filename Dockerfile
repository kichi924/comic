FROM node:22-alpine
WORKDIR /code
COPY --chown=node:node package.json ./
COPY --chown=node:node dist ./dist
RUN mkdir -p /data/media && chown node:node /data/media
USER node
ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "dist/boot.js"]
