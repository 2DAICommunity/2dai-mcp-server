# 2dai hosted MCP server — mcp.2dai.io.
#
# This image runs the HTTP entry (dist/index-http.js) and speaks the MCP
# Streamable HTTP transport in stateless mode. It is completely independent of
# the stdio entry (dist/index.js) that ships to end users via `npx 2dai-mcp-server`;
# both are built from the same sources, and both keep the SDK client per-request
# so nothing leaks across sessions.

FROM node:24-trixie-slim AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:24-trixie-slim
# Debian's package indexes. Docker re-checks them at every build, so the apt layer below is rebuilt as soon as Debian
# publishes a fix, and stays cached otherwise (a plain cached `apt-get upgrade` kept weeks-old packages).
ADD http://deb.debian.org/debian-security/dists/trixie-security/InRelease /tmp/apt-index/security
ADD http://deb.debian.org/debian/dists/trixie-updates/InRelease /tmp/apt-index/updates
ADD http://deb.debian.org/debian/dists/trixie/InRelease /tmp/apt-index/main
RUN apt-get update -y && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y && apt-get clean && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=builder /app/dist ./dist
USER node
EXPOSE 3100
CMD ["node", "dist/index-http.js"]
