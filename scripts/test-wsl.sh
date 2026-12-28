#!/bin/sh
# Exercise the WSL copy and ownership checks without touching a distro or daemon.
set -eu
cd "$(dirname "$0")/.."
sh -n deploy/start-wsl.sh
bash -n deploy/start-wsl.sh
sh -n deploy/easy-linux.sh
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
export HOME="$tmp/home"
mkdir -p "$HOME" "$tmp/bin" "$tmp/Тест Apex"
printf '%s\n' '#!/bin/sh' 'echo "${TEST_MODE:-mirrored}"' > "$tmp/bin/wslinfo"
printf '%s\n' '#!/bin/sh' 'echo 1000' > "$tmp/bin/id"
chmod +x "$tmp/bin/"*
export PATH="$tmp/bin:$PATH"
cp -r deploy scripts web .dockerignore Dockerfile compose.yaml requirements-linux.lock cars.json CARS_NOTICE.md VERSION server.py "$tmp/Тест Apex/"
cd "$tmp/Тест Apex"
printf '%s\n' '#!/bin/sh' 'echo ran >> "$HOME/log"' > deploy/easy-linux.sh
touch .env
mkdir data
touch data/private
if TEST_MODE=nat bash deploy/start-wsl.sh; then exit 1; fi
test ! -e "$HOME/gt7"
ln -s "$PWD" "$HOME/gt7"
if bash deploy/start-wsl.sh; then exit 1; fi
unlink "$HOME/gt7"
mkdir -p "$HOME/gt7/deploy"
cp deploy/easy-linux.sh "$HOME/gt7/deploy/"
touch "$HOME/gt7/server.py"
if bash deploy/start-wsl.sh; then exit 1; fi
test ! -e "$HOME/log"
mv "$HOME/gt7" "$HOME/other"
bash deploy/start-wsl.sh
test ! -e "$HOME/gt7/.env"
test ! -e "$HOME/gt7/data"
bash deploy/start-wsl.sh
echo mismatch > VERSION
if bash deploy/start-wsl.sh; then exit 1; fi
test "$(wc -l < "$HOME/log")" = 2
echo 'WSL staging (simulated networking mode) PASS'
