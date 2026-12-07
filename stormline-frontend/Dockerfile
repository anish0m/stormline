FROM node:24-alpine

WORKDIR /app

# Install dependencies first so this layer is cached between code changes
COPY package.json package-lock.json ./
RUN npm ci

COPY . .

EXPOSE 5173

# vite.config.ts already sets host: true and port 5173 (strictPort)
CMD ["npm", "run", "dev"]
