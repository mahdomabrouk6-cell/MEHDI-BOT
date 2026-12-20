FROM node:20-bookworm-slim

WORKDIR /app

# Build and media tools
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    ffmpeg \
    yt-dlp \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm install --omit=dev --no-audit --no-fund

# Install pm2 globally
RUN npm install -g pm2 qrcode-terminal

COPY . .
RUN ln -s /app/config.js /config.js
EXPOSE 3000

CMD ["npm", "start"]
