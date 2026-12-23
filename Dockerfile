# Web app / worker image. Sandboxes for agent code are separate containers started through the Docker socket.
FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 docker.io ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY . .
ENV NODE_ENV=production PORT=8787 HOST=0.0.0.0
EXPOSE 8787
CMD ["node", "src/main.js"]
