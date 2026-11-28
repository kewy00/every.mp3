# Stage 1: Build bgutil-ytdlp-pot-provider HTTP server (Node.js)
FROM node:22-slim AS pot-builder
RUN apt-get update && \
    apt-get install -y --no-install-recommends git ca-certificates && \
    git clone --depth 1 --branch 2.0.2 https://github.com/Brainicism/bgutil-ytdlp-pot-provider.git /pot && \
    cd /pot/server && \
    npm ci --no-audit --no-fund && \
    npx tsc && \
    npm prune --omit=dev && \
    apt-get clean && rm -rf /var/lib/apt/lists/*

# Stage 2: Final every.mp3 engine + yt-dlp + bgutil plugin + PO Token server
FROM node:22-slim

# Install FFmpeg, curl, ca-certificates, standalone yt-dlp (nightly), and bgutil PO Token plugin
RUN apt-get update && \
    apt-get install -y --no-install-recommends ffmpeg curl ca-certificates && \
    ARCH="$(uname -m)" && \
    if [ "$ARCH" = "aarch64" ] || [ "$ARCH" = "arm64" ]; then \
      YTDLP_BIN="yt-dlp_linux_aarch64"; \
    else \
      YTDLP_BIN="yt-dlp_linux"; \
    fi && \
    curl -fsSL "https://github.com/yt-dlp/yt-dlp-nightly-builds/releases/latest/download/${YTDLP_BIN}" -o /usr/local/bin/yt-dlp && \
    chmod a+rx /usr/local/bin/yt-dlp && \
    mkdir -p /etc/yt-dlp/plugins && \
    curl -fsSL "https://github.com/Brainicism/bgutil-ytdlp-pot-provider/releases/download/2.0.2/bgutil-ytdlp-pot-provider.zip" -o /etc/yt-dlp/plugins/bgutil-ytdlp-pot-provider.zip && \
    yt-dlp --version && \
    apt-get clean && rm -rf /var/lib/apt/lists/*

COPY --from=pot-builder /pot/server/build /opt/bgutil-pot/build
COPY --from=pot-builder /pot/server/node_modules /opt/bgutil-pot/node_modules
COPY --from=pot-builder /pot/server/package.json /opt/bgutil-pot/package.json

WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev

COPY src ./src

ENV PORT=7860
ENV BGUTIL_POT_URL=http://127.0.0.1:4416
EXPOSE 7860

CMD ["sh", "-c", "node /opt/bgutil-pot/build/main.js --host 127.0.0.1 --port 4416 & exec npm start"]
