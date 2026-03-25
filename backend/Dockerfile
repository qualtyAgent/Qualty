# Multi-stage build: deps → build → runtime

# ---- Stage 1: deps ----
FROM node:22-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

# ---- Stage 2: build ----
FROM deps AS build
WORKDIR /app
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src/ src/
RUN npx nest build

# Strip devDependencies (eslint, prettier, typescript, etc.)
RUN npm prune --omit=dev

# ---- Stage 3: runtime ----
FROM node:22-slim AS runtime

# Patch OS-level vulnerabilities in the base image
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/package.json ./
COPY drizzle/ ./drizzle/

LABEL org.opencontainers.image.source=https://github.com/qualtyAgent/larpscan

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

CMD ["node", "dist/main.js"]
