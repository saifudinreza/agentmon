#!/bin/sh
# Satu perintah untuk menjalankan relay sendiri: ./deploy/selfhost/up.sh relay.contoh.com
# Rahasia dibuat sekali dan disimpan di deploy/selfhost/.env (diabaikan git); menjalankan ulang tidak menggantinya.
set -eu
cd "$(dirname "$0")"

command -v docker >/dev/null 2>&1 || { echo "Docker belum terpasang: https://docs.docker.com/engine/install/" >&2; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "Butuh Docker Compose v2 (perintah 'docker compose')." >&2; exit 1; }

# Browser mengirim origin berhuruf kecil, jadi domain disimpan huruf kecil.
domain=$(printf '%s' "${1:-}" | tr 'A-Z' 'a-z')
if [ -f .env ]; then
  saved=$(sed -n 's/^DOMAIN=//p' .env)
  if [ -n "$domain" ] && [ "$domain" != "$saved" ]; then
    echo "deploy/selfhost/.env sudah memakai domain $saved. Ubah DOMAIN di berkas itu bila memang pindah." >&2
    exit 1
  fi
  domain="$saved"
fi
case "$domain" in
  "" | *[!A-Za-z0-9.-]*) echo "Pemakaian: up.sh <domain>   (nama saja, tanpa https://), misalnya relay.contoh.com" >&2; exit 2 ;;
esac

random() { od -An -N32 -tx1 /dev/urandom | tr -d ' \n'; }

if [ ! -f .env ]; then
  umask 077
  {
    echo "DOMAIN=$domain"
    echo "POSTGRES_PASSWORD=$(random)"
    echo "ADMIN_SECRET=$(random)"
  } >.env.new
  mv .env.new .env
fi

docker compose build

# Kunci Web Push dibuat dari gambar relay, jadi server tidak butuh Node.
if ! grep -q '^VAPID_PRIVATE_KEY=' .env; then
  keys=$(docker compose run --rm --no-deps -T relay node --import tsx src/push-cli.ts keys | grep -E '^VAPID_(PUBLIC|PRIVATE)_KEY=')
  [ "$(printf '%s\n' "$keys" | wc -l)" -eq 2 ] || { echo "Gagal membuat kunci Web Push." >&2; exit 1; }
  printf '%s\n' "$keys" >>.env
fi

docker compose up -d

cat <<EOF

Relay berjalan.
  Aplikasi HP : https://$domain
  Alamat relay: https://$domain/relay

Di laptop (isi AGENTMON_ADMIN_SECRET dengan ADMIN_SECRET dari deploy/selfhost/.env di server ini):
  pnpm --filter @agentmon/bridge cli setup --relay https://$domain/relay
EOF
