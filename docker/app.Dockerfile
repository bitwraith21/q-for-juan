FROM node:24-bookworm-slim AS frontend
WORKDIR /build
COPY package*.json ./
RUN npm ci
COPY vite.config.* tsconfig.json ./
COPY resources resources
RUN npm run build

FROM composer:2 AS composer
FROM php:8.5-fpm-bookworm AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends git unzip libpq-dev libzip-dev libonig-dev \
    && docker-php-ext-install pdo_pgsql pcntl zip mbstring \
    && pecl install redis && docker-php-ext-enable redis \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY docker/uploads.ini /usr/local/etc/php/conf.d/queue-uploads.ini
COPY --from=composer /usr/bin/composer /usr/bin/composer
COPY . .
COPY --from=frontend /build/public/build public/build
RUN composer install --no-dev --prefer-dist --no-interaction --optimize-autoloader \
    && mkdir -p storage/framework/cache storage/framework/sessions storage/framework/views storage/app/commercials /recovery-control \
    && chown -R www-data:www-data storage bootstrap/cache /recovery-control \
    && chmod -R u+rwX storage bootstrap/cache /recovery-control
USER www-data

FROM runtime AS cloud-worker
USER root
RUN apt-get update && apt-get install -y --no-install-recommends awscli postgresql-client python3 \
    && rm -rf /var/lib/apt/lists/* \
    && sed -i 's/\r$//' /app/docker/rds-recovery.py && chmod 755 /app/docker/rds-recovery.py
USER www-data

FROM caddy:2 AS gateway
COPY --from=runtime /app/public /app/public
COPY docker/Caddyfile /etc/caddy/Caddyfile
