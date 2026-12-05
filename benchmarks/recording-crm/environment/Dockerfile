FROM mcr.microsoft.com/playwright:v1.63.0-noble
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ripgrep curl python3 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY payload/ /app/
RUN npm ci --omit=dev --ignore-scripts
ENV CI=1
