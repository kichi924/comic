#!/bin/sh
# Run in a local release folder. Credentials are generated once and kept outside the image.
set -eu
cd "$(dirname "$0")"
if [ ! -f dist/boot.js ] || [ ! -f dist/migrate.js ]; then
  echo '请使用预构建运行包，或先执行 npm run build。' >&2
  exit 1
fi
if [ ! -f .env.compose ]; then
  umask 077
  secret=$(openssl rand -hex 32)
  password=$(openssl rand -hex 24)
  ( set -C; printf 'LOCAL_APP_SECRET=%s\nLOCAL_DB_PASSWORD=%s\n' "$secret" "$password" > .env.compose )
fi
docker compose --env-file .env.compose up -d --build
echo "本地演示启动中，请打开 http://127.0.0.1:${LOCAL_WEB_PORT:-3000} 。初次启动需要等待数据库就绪。"
