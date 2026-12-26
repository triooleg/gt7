#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
[ "${1:-}" = "--ps5" ] || { echo 'install.sh --ps5 IP [--port PORT]'; exit 2; }
ip=$2
port=${4:-8787}
bind=$(ip -4 route get "$ip" | awk '{for(i=1;i<=NF;i++)if($i=="src")print $(i+1);exit}')
cidr=$(ip -4 -o addr show | awk -v b="$bind" 'index($4,b"/")==1{print $4;exit}')
net=$(python3 - "$cidr" "$ip" "$port" <<'PY'
import ipaddress,sys
net=ipaddress.ip_interface(sys.argv[1]).network
assert net.is_private and ipaddress.ip_address(sys.argv[2]) in net
assert 1024<=int(sys.argv[3])<=65535
print(net)
PY
)
echo "Homecat80: $PWD/{src,model,data,.env}, TCP $bind:$port, UDP 33740"
umask 077
mkdir -p model data
if [ -d src ]; then
  python3 deploy/backup.py
  previous="src-prev-$(date +%s)"
elif ss -lntuH | awk '{print $5}' | grep -Eq ":(33740|$port)$"; then
  echo "Port occupied"; exit 1
fi
if [ -f .env ]; then cp -p .env ".env-prev-$(date +%s)"; fi
printf '%s\n' "GT7_PS5_IP=$ip" "HTTP_BIND=$bind" "HTTP_PORT=$port" "LAN=$net" "LOCAL_UID=$(id -u)" "LOCAL_GID=$(id -g)" >.env
for voice in denis irina dmitri; do
for ext in onnx onnx.json; do
  path=ru_RU-${voice}-medium.$ext
  if [ ! -f "model/$path" ]; then
    curl --retry 3 -fsSL "https://huggingface.co/rhasspy/piper-voices/resolve/main/ru/ru_RU/$voice/medium/$path" -o "model/$path"
  fi
done
done
cfg=ukrainian_tts/medium
for ext in onnx onnx.json; do
  path=uk_UA-${cfg%/*}-${cfg#*/}.$ext
  if [ ! -f "model/$path" ]; then
    curl --retry 3 -fsSL "https://huggingface.co/rhasspy/piper-voices/resolve/main/uk/uk_UA/$cfg/$path" -o "model/$path"
  fi
done
sha256sum -c deploy/checksums
fresh=$(mktemp -d "$PWD/.install.XXXXXXXX")
sh scripts/copy-src.sh "$fresh"
if [ -d src ]; then
  test ! -e "$previous"
  mv src "$previous"
fi
mv "$fresh" src
docker compose build engineer
docker compose run --rm --no-deps -T engineer python prepare_voices.py
docker compose up -d --no-build --force-recreate engineer
echo "http://$bind:$port/"
docker compose exec -T engineer python server.py --pair
