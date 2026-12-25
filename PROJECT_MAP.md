# Карта проекта Homecat 80

Голосовой помощник для Gran Turismo 7. PS5 передаёт состояние машины, минисервер записывает заезд и готовит голос, телефон определяет момент воспроизведения подсказок персонального тренера. Управление остаётся у пилота.

## Путь данных

```mermaid
flowchart LR
  PS[PS5 · GT7] -->|UDP 33740| RX[server.py · Race]
  RX -->|UDP 33739| PS
  RX --> DEC[adapter.py · Decoder]
  DEC --> ENG[engineer.py · Engineer]
  ENG <--> STR[strategy.py]
  ENG --> DB[storage.py · SQLite]
  ENG --> TTS[speech.py · Piper]
  TTS --> API[server.py · HTTP и HTTPS]
  RX -->|WebSocket| UI[web/app.js]
  DB -->|выбранный круг| PROF[personal.py]
  PROF --> PACK[guide.json и WAV]
  PACK --> API
  DB --> API
  API --> UI
  UI <-->|кадр и команда| GUIDE[web/coach.js]
  UI --> AUDIO[Web Audio · телефон]
```

## Где менять поведение

| Задача | Основные файлы | Проверка |
|---|---|---|
| Пропали данные PS5 | [adapter.py](adapter.py), [server.py](server.py) | IP источника, seq, возраст кадров, пауза и финиш |
| Неверное время круга, топливо, пит-стоп | [engineer.py](engineer.py), [strategy.py](strategy.py) | test_homecat.py, сравнение с полным кругом |
| История и экспорт | [storage.py](storage.py), [server.py](server.py) | loadtest.py, сохранение и чтение samples |
| Команды приходят поздно | [web/coach.js](web/coach.js), [web/app.js](web/app.js) | test_guide.js, синхронизация часов, калибровка и проверка на телефоне |
| Изменение эталона и фраз | [personal.py](personal.py), [speech.py](speech.py) | соответствие круга, длительность WAV, отсутствие наложений |
| Установка Android и обновление страницы | [web/index.html](web/index.html), [web/install.js](web/install.js), [манифест](web/manifest.webmanifest), [web/sw.js](web/sw.js), [web/style.css](web/style.css) | smoke.py, запуск из Chrome и с иконки, повторная загрузка |
| Код сопряжения, HTTPS, WebSocket | [server.py](server.py), [deploy/local_tls.py](deploy/local_tls.py) | вход, повторный GET, закрытые API, обмен ping/pong |
| Установка и восстановление | [compose.yaml](compose.yaml), [Dockerfile](Dockerfile), [deploy](deploy/), [scripts](scripts/) | сверить файлы, healthz, состояние гонки, резервная копия |

## Голоса

Параметр engineerVoice в localStorage сохраняет выбор телефона. Список доступных моделей приходит в status.voices. WebSocket получает выбор при подключении и через сообщение voice при смене голоса. Для одного события Race.render запускает синтез только для выбранных клиентами голосов. Готовые команды тренера хранятся отдельно по голосам. Для проверки на записи задайте GT7_TEST_VOICE равным denis, irina или dmitri перед запуском node test_guide.js.

## Две ветви голосовых сообщений

1. **Инженер гонки.** Engineer получает кадры и формирует сообщения о ходе гонки. Сервер синтезирует речь, выдаёт звук по идентификатору и отправляет событие клиенту.
2. **Тренер SUGO.** Профиль sugo107376 создан из круга Prius 1:47.376. Телефон заранее загружает 35 записей и карту шести зон. TrackGuide сопоставляет координаты с трассой, учитывает скорость, возраст кадра и время реакции на каждую педаль. Старые кадры свыше 180 мс отбрасываются. Приоритет у педалей. Событие coach-scheduled означает планирование звука. Реальную реакцию проверяют отдельно.

[build_guide.py](build_guide.py) относится к предыдущему профилю по трём кругам. [radio.html](radio.html), [phrases.json](phrases.json) и audio/ относятся к отдельной панели. Основная страница сервера находится в web/index.html. [demo.py](demo.py) генерирует тестовые данные.

## Сеть и хранение

- Android использует HTTPS на порту 8788. HTTP на порту 8787 оставлен для совместимости. Подставьте адрес своего сервера. Сопряжение раздельное. Переход между адресами может потребовать нового кода.
- Публичные файлы интерфейса ограничены маршрутами в локальной сети. Доступ к API требует сеансовой cookie, кроме POST /api/v1/pair. GET /healthz служит для проверки процесса.
- Под /api/v1/ расположены status, live, guide, audio/{key}, sessions, sessions/{id}/laps, laps/{id}/samples, sessions/{id}/export, compare и reference. В live поступают кадры примерно каждые 50 мс, события голоса и ответы синхронизации.
- SQLite хранит sessions → laps → samples и события events. Репозиторий не содержит базу, модель Piper, ключи TLS, сеансы и персональный пакет WAV. Одного git checkout недостаточно для восстановления работающего сервера.
- На минисервере проект находится в ~/homecat80. Сервис engineer монтирует src в /app, model в /model, data в /data. stage служит для проверки до переключения. Для отката кода см. [manage.sh](deploy/manage.sh). Резервная копия SQLite создаётся [backup.py](deploy/backup.py). Ключи и модель требуют отдельного хранения.

## Проверки и сопровождение

| Среда | Команда | Ожидаемый результат |
|---|---|---|
| Windows, корень проекта | `.venv\Scripts\python test_homecat.py` | проверки состояния гонки и стратегии |
| Node.js, локальный архив | `node test_guide.js` | воспроизведение эталона с разными задержками |
| Linux, подготовленный каталог сервера | `sh scripts/test.sh` | тесты, нагрузка 36 000 кадров, голос и WebSocket в изоляции |
| Локальная история | `git log --oneline --decorate -10` | коммиты и теги выпусков |

[Инструкция](README.md) · [Роли и порядок работы](AGENTS.md) · [Конфигурации агентов](.codex/agents/) · [Изменения](CHANGELOG.md) · [Исходное ТЗ](Homecat80_GT7_v1.1.md) · [История проверок](REPORT.md)

Редакция ТЗ и версия приложения нумеруются независимо. Актуальная версия указана в [VERSION](VERSION).
