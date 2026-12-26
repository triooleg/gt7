#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
test -f server.py
test -d "$1"
cp -a ./*.py VERSION cars.json CARS_NOTICE.md web "$1/"
