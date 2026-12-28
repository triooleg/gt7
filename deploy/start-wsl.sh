#!/bin/bash
# Run from the unpacked Windows folder through Start-Windows.cmd.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
if [[ "$(wslinfo --networking-mode 2>/dev/null || true)" != mirrored ]]; then
    echo 'Потрібен оновлений WSL 2 у режимі mirrored. Перевірте .wslconfig та перезапустіть WSL.' >&2
    exit 1
fi
if [ "$(id -u)" = 0 ]; then
    echo 'Запустіть Ubuntu від звичайного користувача.' >&2
    exit 1
fi
target="$HOME/gt7"
marker=.apexradio-wsl
if [ ! -s VERSION ] || [ ! -f server.py ] || [ ! -f deploy/easy-linux.sh ]; then
    echo 'Розпакуйте весь ZIP у папку та повторіть запуск.' >&2
    exit 1
fi
if [ ! -e "$target" ] && [ ! -L "$target" ]; then
    stage=$(mktemp -d "$HOME/.gt7.XXXXXXXX")
    trap 'rm -rf -- "$stage"' EXIT
    # Copy only the installer and its inputs, never a neighbouring .env or history.
    tar --exclude=__pycache__ --exclude=node_modules -cf - \
        deploy scripts web ./*.py VERSION cars.json CARS_NOTICE.md compose.yaml \
        Dockerfile .dockerignore requirements-linux.lock | tar -xf - -C "$stage"
    cp VERSION "$stage/$marker"
    mv -Tn -- "$stage" "$target"
    test ! -e "$stage"
    trap - EXIT
elif [ -L "$target" ] || [ ! -d "$target" ] || [ ! -O "$target" ] ||
     [ -L "$target/$marker" ] || [ ! -f "$target/$marker" ] ||
     ! cmp -s VERSION "$target/$marker" || ! cmp -s VERSION "$target/VERSION"; then
    echo 'Папка ~/gt7 належить іншій інсталяції або версії. Файли не змінено. Дивіться інструкцію Windows.' >&2
    exit 1
fi
cd "$target"
if [ -L deploy ] || [ -L deploy/easy-linux.sh ] || [ ! -f deploy/easy-linux.sh ] || [ ! -f server.py ]; then
    echo 'Перевірте цілісність інсталяції в ~/gt7.' >&2
    exit 1
fi
exec sh deploy/easy-linux.sh
