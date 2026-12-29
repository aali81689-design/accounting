FROM node:22-slim

WORKDIR /app

# Install dependencies first for better layer caching
COPY package*.json ./
RUN npm ci

# Copy project source and build frontend (no sourcemaps)
COPY . .
RUN npm run build

# Ensure data & uploads directories exist and are writable by non-root user (uid 1000)
RUN mkdir -p /app/data/uploads && chown -R node:node /app

USER node

ENV NODE_ENV=production
ENV PORT=7860
ENV DATA_DIR=/app/data

EXPOSE 7860

CMD ["npm", "start"]
