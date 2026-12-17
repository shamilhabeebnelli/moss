FROM node:22-alpine

WORKDIR /app

COPY package.json ./
COPY bin ./bin
COPY src ./src
COPY lib ./lib
COPY examples/telegram_bot.moss ./examples/telegram_bot.moss

ENV NODE_ENV=production

CMD ["node", "bin/moss.js", "examples/telegram_bot.moss"]
