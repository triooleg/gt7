#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
case "$1" in
 pair) docker compose exec -T engineer python server.py --pair;;
 backup) python3 deploy/backup.py;;
 rollback)
   previous=$(find . -maxdepth 1 -type d -name 'src-prev-[0-9]*' | sort | tail -1)
   test -n "$previous"
   test -f "$previous/server.py"
   python3 deploy/backup.py
   docker compose stop engineer
   mv src "src-saved-$(date +%s)"
   cp -a "$previous" src
   docker compose up -d --no-build --force-recreate;;
 remove) docker compose down;;
 *) echo 'pair | backup | rollback | remove'; exit 2;;
esac
