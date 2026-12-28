#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
unset GT7_PS5_IP HTTP_BIND HTTP_PORT LAN LOCAL_UID LOCAL_GID
compose() { docker compose -p homecat80 -f compose.yaml "$@"; }
case "${1:-}" in
 pair)
   python3 deploy/preflight.py start
   compose up -d --no-build --no-recreate --wait --wait-timeout 120 engineer
   awk -F= '/^HTTP_BIND=/{a=$2}/^HTTP_PORT=/{p=$2}END{print "http://" a ":" p "/"}' .env
   compose exec -T engineer python server.py --pair;;
 backup) python3 deploy/backup.py;;
 rollback)
   python3 deploy/preflight.py start
   previous=$(find . -maxdepth 1 -type d -name 'src-prev-[0-9]*' | sort | tail -1)
   test -n "$previous"
   test -f "$previous/server.py"
   python3 deploy/backup.py
   compose stop engineer
   mv src "src-saved-$(date +%s)"
   cp -a "$previous" src
   compose up -d --no-build --wait --wait-timeout 120 --force-recreate engineer;;
 remove) python3 deploy/preflight.py >/dev/null; compose down;;
 *) echo 'pair | backup | rollback | remove'; exit 2;;
esac
