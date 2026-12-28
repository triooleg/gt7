#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
umask 077
# WSL imports Windows PATH. Ignore Docker Desktop tools outside this Ubuntu.
case "$(command -v docker || true)" in
  /mnt/*) PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin; export PATH ;;
esac
echo 'APEX RADIO  /  Налаштування сервера'
if [ "$(id -u)" = 0 ]; then echo 'Увійдіть як звичайний користувач без sudo.'; exit 1; fi
if ! command -v docker >/dev/null; then
  echo 'Docker не знайдено. В Ubuntu 24.04 можна встановити Docker та потрібні пакети.'
  echo 'Доступ до групи docker дає права адміністратора. Тільки для власного ПК.'
  printf 'Встановити пакети та додати ваш обліковий запис до docker? [y/N] '
  read -r answer
  [ "$answer" = y ] || exit 1
  . /etc/os-release
  [ "$ID:$VERSION_ID" = ubuntu:24.04 ] || { echo 'Встановіть Docker Engine та Compose v2 за інструкцією для вашої ОС.'; exit 1; }
  command -v sudo >/dev/null && [ -d /run/systemd/system ] || {
    echo 'Увімкніть systemd в Ubuntu і перевірте доступ до sudo.'; exit 1
  }
  sudo apt-get update
  sudo apt-get install docker.io docker-compose-v2 curl iproute2 python3
  sudo systemctl enable --now docker
  sudo usermod -aG docker "$(id -un)"
  echo 'Вийдіть з облікового запису та увійдіть знову. Для WSL закрийте Ubuntu та виконайте wsl --terminate Ubuntu-24.04 у PowerShell. Повторіть запуск.'
  exit 0
fi
for x in ip ss curl python3 sha256sum; do
  command -v "$x" >/dev/null || { echo "Бракує $x. Див. інструкцію Linux."; exit 1; }
done
status=$(python3 deploy/preflight.py)
if [ "$status" != new ]; then
  echo '1  Запустити сервер або отримати новий код'
  echo '2  Зробити резервну копію бази'
  echo '3  Змінити адресу PS5 і перебудувати сервер після завершення гонки'
  printf 'Виберіть дію [1/2/3] '
  read -r choice
  case "$choice" in
    1) exec sh deploy/manage.sh pair;;
    2) exec sh deploy/manage.sh backup;;
    3) ;;
    *) exit 1;;
  esac
fi
echo 'На PS5 відкрийте Налаштування → Мережа → Стан підключення.'
printf 'Введіть IPv4 консолі (наприклад 192.168.1.50) > '
read -r addr
python3 deploy/preflight.py "$addr" 8787 >/dev/null
printf 'Гонку завершено? Встановити та запустити сервер [y/N] '
read -r answer
[ "$answer" = y ] || exit 1
exec sh deploy/install.sh --ps5 "$addr" --port 8787
