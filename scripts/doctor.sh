#!/bin/sh
set -eu
[ "$1" = "--ps5" ]
head -2 /etc/os-release
uname -m
python3 --version
ip -4 route get "$2"
ip -4 -br addr
ss -lntu | grep -E ':(33740|8787) ' || true
df -h .
docker compose version
docker compose ps
