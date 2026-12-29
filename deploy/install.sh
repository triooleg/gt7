#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
umask 077
if [ "${1:-}" != --ps5 ] || { [ "$#" != 2 ] && { [ "$#" != 4 ] || [ "$3" != --port ]; }; }; then
  echo 'install.sh --ps5 IP [--port PORT]'; exit 2
fi
ip=$2
port=${4:-8787}
network=$(python3 deploy/preflight.py "$ip" "$port")
bind=${network% *}
net=${network#* }
echo "Apex Radio  TCP $bind:$port  UDP 33740"
unset GT7_PS5_IP HTTP_BIND HTTP_PORT LAN LOCAL_UID LOCAL_GID
work=$(mktemp -d "$PWD/.install.XXXXXXXX")
fresh="$work/src"
stamp=$(date +%s)
previous="src-prev-$stamp"
oldenv=".env-prev-$stamp"
test ! -e "$previous" && test ! -e "$oldenv" || exit 1
trap 'rm -rf -- "$work"' EXIT
mkdir -p model data "$fresh"
sh scripts/copy-src.sh "$fresh"
# Keep other local choices, e.g. GT7_FORMAT. Do not source a .env as code.
if [ -f .env ]; then
  awk '!/^[[:space:]]*(export[[:space:]]+)?(GT7_PS5_IP|HTTP_BIND|HTTP_PORT|LAN|LOCAL_UID|LOCAL_GID)[[:space:]]*=/' .env >"$work/settings"
fi
printf '%s\n' "GT7_PS5_IP=$ip" "HTTP_BIND=$bind" "HTTP_PORT=$port" "LAN=$net" "LOCAL_UID=$(id -u)" "LOCAL_GID=$(id -g)" >>"$work/settings"

# Download to a different filename. A partial model never becomes the installed one.
tr -d '\r' < deploy/checksums > "$work/checksums"
while read -r checksum path; do
  [ -n "$path" ] || continue
  if [ -f "$path" ] && printf '%s  %s\n' "$checksum" "$path" | sha256sum -c --status; then continue; fi
  file=${path#model/}
  case "$file" in
    ru_RU-*-medium.onnx*) voice=${file#ru_RU-}; folder=ru/ru_RU/${voice%-medium.*}/medium;;
    en_US-libritts_r-medium.onnx*) folder=en/en_US/libritts_r/medium;;
    uk_UA-ukrainian_tts-medium.onnx*) folder=uk/uk_UA/ukrainian_tts/medium;;
    *) echo 'Невідома модель у deploy/checksums.'; exit 1;;
  esac
  echo "Завантаження $file"
  curl --retry 3 --connect-timeout 20 -fsSL "https://huggingface.co/rhasspy/piper-voices/resolve/main/$folder/$file" -o "$work/model"
  (cd "$work" && printf '%s  model\n' "$checksum" | sha256sum -c -)
  mv -f "$work/model" "$path"
done < "$work/checksums"
sha256sum -c "$work/checksums"
docker compose -p homecat80 -f compose.yaml --env-file "$work/settings" build engineer
python3 deploy/backup.py
echo 'Підготовка голосів…'
docker run --rm --label com.docker.compose.project=apex-temporary --network none --read-only --cap-drop ALL --security-opt no-new-privileges:true \
  --tmpfs /tmp:size=32m --cpus 2 --memory 900m --user "$(id -u):$(id -g)" \
  -e DATA=/data -e HOME=/tmp -e OMP_NUM_THREADS=2 \
  -v "$fresh:/app:ro" -v "$PWD/model:/model:ro" -v "$PWD/data:/data" \
  homecat80:voice python prepare_voices.py
# Recheck the Docker owner and address after a potentially long build.
test "$(python3 deploy/preflight.py "$ip" "$port")" = "$network" || exit 1
if [ -f .env ]; then cp -p .env "$oldenv"; fi
if [ -d src ]; then mv src "$previous"; fi
mv "$fresh" src
mv "$work/settings" .env
start() {
  docker compose -p homecat80 -f compose.yaml up -d --wait --wait-timeout 120 --no-build --force-recreate engineer
}
if ! start; then
  if [ -d "$previous" ] && [ -f "$oldenv" ]; then
    mv src "src-saved-$stamp"
    mv "$previous" src
    cp -p "$oldenv" .env
    echo 'Повертаємо попередні файли сервера.'
    start
  fi
  echo 'Сервер не запустився. Перевірте docker compose ps.'
  exit 1
fi
echo "http://$bind:$port/"
docker compose -p homecat80 -f compose.yaml exec -T engineer python server.py --pair
