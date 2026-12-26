# Карта проекта Homecat 80

Голосовой помощник для Gran Turismo 7. PS5 передаёт состояние машины, минисервер записывает заезд и готовит голос, телефон определяет момент воспроизведения подсказок персонального тренера. Управление остаётся у пилота.

## Украинский интерфейс 1.17.0

web/locale.js применяет словарь web/uk.js к экрану подключения, панелям и живой телеметрии, включая теневой DOM гонки. Исходные подписи хранятся отдельно от команд тренера. web/sw.js читает выбор при отсутствии связи. test-portrait.cjs проверяет переключение, перезапуск, голос и соединение.

## GT7 Vision · прототип 1.16.0

web/vision.js калибрует области локально. vision_lab.py запускает изолированный синтетический эксперимент, vision.py фильтрует события без передачи в голос. Проверки в test-vision.cjs, test_vision.py, test_vision_lab.py и test_journey.py. Результаты и ограничения в REPORT-1.16.0.md.

## История и анализ 1.15.0

storage.py добавляет lap_meta и lap_reviews в SQLite v2 без замены кругов. history.py, overlay.py и web/analysis.js обслуживают сводку, экспорт и синхронные графики. vault.py работает только с локальными снимками. Проверки в test_history.py, test_overlay.py, test_vault.py, test-analysis.cjs, history_bench.py и loadtest.py с HISTORY_BENCH=1.

## Стратегия и пит-стопы 1.14.0

planner.py перебирает варианты через защищённый POST /api/v1/strategy в отдельном потоке. web/strategy-view.js хранит шаблоны, web/strategy-live.js обновляет наблюдения и выбранный вариант. web/race.js выводит единый прогноз, web/app.js и radio.py отвечают за речь. Проверки в test_planner.py, test_review_api.py и test-strategy-*.cjs.

## Техника управления 1.13.0

pedals.py измеряет переходы и сжимает графики. corners.py и corner_advice.py связывают их с эталоном и двумя общими целями. web/corner-view.js отображает графики. Проверки в test_pedals.py, test_review_api.py, test_corner_advice.py и test-corner-view.cjs.

## Разбор поворотов 1.12.0

optimal.py фиксирует источники. corners.py разбивает круг без двойного учёта, corner_advice.py ранжирует советы. server.py хранит временные привязки профиля и обслуживает /api/v1/corners. web/corner-view.js и web/app.js показывают таблицу и управляют фокусом. Проверки в test_corners.py, test_corner_advice.py, test-corner-view.cjs.

## Шины и сцепление 1.11.0

grip.py, adapter.py, stint.py и tyre_life.py оценивают отклонения и сопоставимость торможений. web/heat.js, web/race.js и web/pit.js отвечают за температуру, предупреждения и обслуживание. radio.py ограничивает набор фраз. Проверки в test_grip.py, test_radio.py, test-heat.cjs и test-wheels.cjs.

## Телеметрия и речь 1.10.0

- adapter.py выбирает heartbeat и читает базовые поля через gt-telem. [Матрица форматов](TELEMETRY.md). server.py фильтрует адрес отправителя, пересинхронизирует советы и собирает задержки. Настройка GT7_FORMAT по умолчанию A.
- capture.py записывает в data/captures файлы .hc7 через ограниченную очередь. В заголовке версия приложения и адаптера, режим и необязательная версия игры. В событиях смещение в микросекундах, номер кадра, результат чтения, формат, длина и исходные байты. Маркер конца нужен для обнаружения обрыва.
- diagnostics.py обслуживает защищённые GET и POST /api/v1/captures и WebSocket /api/v1/replay/{id}/live. replay.py запускает отдельный Race с виртуальными часами, без записи в SQLite и без сокета PS5. В контейнере `python replay.py` выводит список, `python replay.py ID` открывает запись на паузе. Для поиска воспроизводятся события с начала, лимиты 30 с и 900 000 событий.
- web/telemetry.js управляет диагностикой и отдельным окном повтора. Время указано в мс для p50, p95 и p99. Обработка измерена от получения датаграммы до конца обработки. «До отправки» отсчитывается от поступления кадра, доставка оценивается от отправки с поправкой по ping. Половина RTT служит оценкой неопределённости. Время старта API отсчитывается от вызова speak, очередь телефона включает ожидание до запланированного старта.
- speech.py связывает голос с моделью и языком. ukrainian.py переводит фразы, числа читает num2words. prepare_voices.py создаёт недостающие файлы без перезаписи эталона. web/app.js хранит выбор в engineerVoice. Имена с суффиксом _uk выбирают украинское произношение трёх исходных голосов.
- Новые проверки в test_capture.py, test_replay.py, test_formats.py, test_diagnostics.py, test_voice_options.py, test_ukrainian.py, test-portrait.cjs и bench_capture.py.

## План остановки и направление движения 1.9.1

- strategy.py вычисляет pit_window. engineer.py выбирает долю расхода по профилю, дистанции или сохраняет план на линии. Значения fill, target, balance и entry_fuel в единицах датчика, balance_pct в процентах полного бака. В литры переводить только при подтверждённом режиме litres.
- server.py передаёт plan и fuelMetrics с единицами, состоянием, источником и возрастом в мс. server.py и web/app.js сверяют planVersion, сессию и круг при выдаче речи. web/race.js показывает три значения и детали. Проверки в test_fuel_strategy.py, test_plan_queue.py и test-wheels.cjs.
- adaptive.py и web/coach.js проверяют направление по касательной и перемещению вдоль траектории. Регрессии в test_direction.py, test-direction.cjs и test-portrait.cjs.
- scripts/copy-src.sh собирает исходники для deploy/install.sh и scripts/test.sh. В .github/workflows/tests.yml три независимые проверки без моделей и личных заездов.

## Цель тренировки 1.9.0

- web/app.js хранит coachProgress на телефоне. Запрос /api/v1/training получает mode=speed или mode=stable. Смена режима отменяет применение устаревших ответов.
- server.py разделяет кэш профилей по режимам. В режиме стабильности adaptive.py сравнивает пригодные круги с закреплённым по времени, сервер пропускает расчёт участков, а web/coach.js сохраняет исходные точки и скорость. Измерение реакции работает независимо от цели.
- Проверки выбора круга и режима находятся в test_adaptive.py, test-adaptive.cjs и test-portrait.cjs.

## Пит-стоп и комплект 1.8.0

- pitstop.py распознаёт ограничитель, стоянку и обслуживание. server.py сохраняет результат в events, передаёт pitStop и stint по WebSocket. Короткие переходные кадры до 120 мс не разрывают заезд. engineer.py исключает круг обслуживания из эталонов и расхода.
- stint.py хранит выбор пилота на время заезда. POST /api/v1/tyres проверяет текущий заезд и остановку. tyre_life.py оценивает изменение эффективности торможения по сопоставимым зонам. web/pit.js управляет карточками на телефоне.
- Тренер повторно ищет профиль по свежей траектории. optimal.py исключает подозрительно короткие участки и возвращает суммарный резерв. web/coach.js взвешивает поправки по доле выигрыша.
- Дополнительные проверки включают python -m unittest test_pitstop test_tyre_life, node test-pit.cjs, node test-adaptive.cjs, node test-portrait.cjs.

## Адаптивный тренер 1.7.0

- server.py обслуживает защищённые маршруты /api/v1/training и /api/v1/sessions/{id}/identity. adaptive.py выбирает запись по ID машины и координатам, learn_track.py строит зоны, optimal.py сравнивает участки в фоновом потоке. База заездов открывается для чтения.
- web/coach.js рассчитывает опережение и точки педалей на телефоне. web/app.js загружает фразы и выбирает приоритет. web/weather.js ведёт ручной отсчёт по радару. Скольжение не меняет выбранное покрытие.
- car_names.py читает cars.json, источники указаны в CARS_NOTICE.md. track_names.py использует ресурсы gt-telem и ориентиры SUGO. Правки названий на телефоне не меняют телеметрию.
- Проверки включают python -m unittest test_adaptive test_optimal test_learn_track test_car_names test_track_names, node test-weather.cjs и node test-adaptive.cjs. Для повторения личного круга с адаптацией задайте GT7_ADAPTIVE=1 перед node test_guide.js.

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
| Команды приходят поздно | [web/coach.js](web/coach.js), [web/app.js](web/app.js) | test_guide.js, синхронизация часов, поправки опережения и проверка на телефоне |
| Изменение эталона и фраз | [personal.py](personal.py), [speech.py](speech.py) | соответствие круга, длительность WAV, отсутствие наложений |
| Установка Android и обновление страницы | [web/index.html](web/index.html), [web/install.js](web/install.js), [манифест](web/manifest.webmanifest), [web/sw.js](web/sw.js), [web/style.css](web/style.css) | smoke.py, запуск из Chrome и с иконки, повторная загрузка |
| Код сопряжения, HTTPS, WebSocket | [server.py](server.py), [deploy/local_tls.py](deploy/local_tls.py) | вход, повторный GET, закрытые API, обмен ping/pong |
| Установка и восстановление | [compose.yaml](compose.yaml), [Dockerfile](Dockerfile), [deploy](deploy/), [scripts](scripts/) | сверить файлы, healthz, состояние гонки, резервная копия |

## Экран гонки

[web/race.js](web/race.js) создаёт изолированную панель внутри Shadow DOM. После updateCoach один обработчик frame передаёт кадр и привязку тренера панели. На телефоне вызов start открывает панель после подтверждения сеанса. При повторном подключении сохраняется выбранный экран. Второго потока нет. Вызов cue связан с фактическим планированием Web Audio. При потере свежести за 180 мс пропадают команда и привязка, за 750 мс гаснут динамические данные.

[adapter.py](adapter.py) сохраняет порядок FL, FR, RL, RR в tyres и wheelKmh. Линейная скорость в км/ч равна модулю угловой скорости в рад/с, умноженному на радиус в метрах и на 3,6. См. [описание полей пакета](https://docs.gt7-datalogger.com/internals/telemetry-capture/). Каждый недоступный канал передаётся как null. Необязательный массив tyreWearPct означает именно процент износа от 0 до 100. Текущий адаптер не подставляет этот массив. Данные подвески, температуры и разность скоростей не подтверждают износ или работу ABS.

[portrait.html](portrait.html) использует тот же компонент в режиме демонстрации с отдельными данными. Синтетическая борьба в приложение не подключена. Поле pos содержит собственные координаты. Показания race_start_pos не прошли сверку с текущим местом на HUD.

### Настройки во время гонки

Стрелка открывает диалог raceSettings с разделом звука, а ☰ открывает тот же диалог на вкладке заезда. Контролы тренера, звука и диагностики временно перемещаются в окно через openPanel. При закрытии restorePanel возвращает те же элементы на обычную панель. При смене голоса активный тренер перезагружает пакет команд. История и колёса открываются отдельными окнами.

## Голоса

Кнопка quickCoach в web/race.js и кнопка coachStart в web/index.html вызывают startCoach в web/app.js. Команды загружаются в память, поправки к 480 и 550 мс применяются при обработке каждого кадра. TrackGuide.onSkip сообщает причину пропуска действия. Уход в фон сбрасывает позицию. Возврат запускает recover и синхронизацию с сервером.

logVoice ведёт локальный журнал и отправляет структурированные события voice-log через WebSocket. В server.py parse_voice_log проверяет поля, record_voice_log пишет события в SQLite, GET /api/v1/voice-log после сопряжения выдаёт до 80 записей в обратном порядке. cue_id связывает этапы команды, source_id связывает серверную фразу с исходным событием. Для проверки времени используйте seq, age_ms, wait_ms, lead_ms и target_ms. Запуск аудиобуфера не доказывает физическую слышимость.

[race_position.py](race_position.py) проверяет данные gridPosition и totalCars. PositionTracker сравнивает два устойчивых значения при непрерывном движении и не считает постоянное стартовое место текущим. [test_position.py](test_position.py) проверяет пропуски, паузы, старт и смену позиций.

В engineer.py prepare_fuel рассчитывает прогноз от линии старта, fuel_update обновляет запас в кругах и отправляет сводку. В server.py очередь updates хранит последнее сообщение каждого вида position и fuel. В web/app.js playUpdate проверяет актуальность перед воспроизведением.

Engineer.confirm_lap и report_lap в engineer.py подтверждают время GT7 и сравнивают результаты в пределах заезда. В server.py событие lap_result ждёт синтеза отдельно от обычной сводки. В web/app.js функция playLapReport проверяет заезд, круг и срок действия и возвращается к прерванной записи после команд тренера.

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
| Windows, корень проекта | `.venv\Scripts\python -m unittest test_homecat test_position` | проверки состояния гонки и стратегии |
| Node.js | `node test-wheels.cjs` | шины, отсутствие износа, дистанция, топливо, финиш и потеря привязки |
| Node.js с playwright-core 1.63 и браузерами | `node test-portrait.cjs` | тестовые кадры в Chromium и WebKit, шесть размеров, блокировка хранилища, повторное подключение |
| Node.js, локальный архив | `node test_guide.js` | воспроизведение эталона с разными задержками |
| Linux, подготовленный каталог сервера | `sh scripts/test.sh` | тесты, нагрузка 36 000 кадров, голос и WebSocket в изоляции |
| Локальная история | `git log --oneline --decorate -10` | коммиты и теги выпусков |

[Инструкция](README.md) · [Роли и порядок работы](AGENTS.md) · [Конфигурации агентов](.codex/agents/) · [Изменения](CHANGELOG.md) · [Исходное ТЗ](Homecat80_GT7_v1.1.md) · [История проверок](REPORT.md)

Редакция ТЗ и версия приложения нумеруются независимо. Актуальная версия указана в [VERSION](VERSION).
