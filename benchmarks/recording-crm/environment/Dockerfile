FROM mcr.microsoft.com/playwright:v1.63.0-noble@sha256:eff16c30e6f3f4af0a03fa4b706120d5e9b0891c344a27d64559aff5900a4a27
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ripgrep curl python3 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY payload/ /app/
RUN npm ci --omit=dev --ignore-scripts
ENV CI=1
