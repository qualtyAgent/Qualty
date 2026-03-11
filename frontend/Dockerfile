# Multi-stage build: node builder → nginx serve
# Uses node:22-alpine (not slim) because the frontend has no native
# dependencies like Playwright — alpine is smaller and faster.

# ---- Stage 1: build ----
# Install deps and build the Vite frontend into /app/dist
FROM node:22-alpine AS builder

# Patch OS-level vulnerabilities in the base image
RUN apk upgrade --no-cache

WORKDIR /app

# Copy package files first for layer caching — deps change less
# often than code, so this layer stays cached across code changes.
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

# Copy all source code
COPY . .

# VITE_* vars are baked into the JS bundle at build time by Vite.
# .env files are .dockerignore'd, so each var must be passed explicitly
# as a --build-arg in the deploy scripts.
ARG VITE_API_BASE_URL=/api/v1
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}

# Google Apps Script webhook URL for the waitlist form submissions.
ARG VITE_GOOGLE_SHEETS_WEBHOOK_URL
ENV VITE_GOOGLE_SHEETS_WEBHOOK_URL=${VITE_GOOGLE_SHEETS_WEBHOOK_URL}

# Build the Vite app — output goes to /app/dist
RUN npm run build

# ---- Stage 2: serve ----
# Serve the built static files with a lightweight Nginx image (~7MB)
FROM nginx:alpine

# Patch OS-level vulnerabilities in the base image
RUN apk upgrade --no-cache

# Copy our custom Nginx config (SPA routing + asset caching)
COPY nginx.conf /etc/nginx/conf.d/default.conf

# Copy the built frontend from the builder stage
COPY --from=builder /app/dist /usr/share/nginx/html

LABEL org.opencontainers.image.source=https://github.com/qualtyAgent/larpscan

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
