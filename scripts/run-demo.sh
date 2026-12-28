#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
echo "http://127.0.0.1:18787/ (demo)"
docker run --rm --label com.docker.compose.project=apex-temporary --network host -v "$PWD/src:/app:ro" -v "$PWD/model:/model:ro" -e HOME=/tmp -e DATA=/tmp/demo -e SOURCE=demo -e HTTP_PORT=18787 homecat80:voice sh -c 'python server.py --pair && exec python server.py'
