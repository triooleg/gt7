#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
for script in test_homecat.py loadtest.py smoke.py; do
 docker run --rm -v "$PWD/src:/app:ro" -v "$PWD/model:/model:ro" --network none -e HOME=/tmp homecat80:voice python "$script"
done
