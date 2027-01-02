# Карта проекта Homecat 80

## 3.41.0 · Нумерация и техника

- `turn_layout.py` определяет зоны по геометрии и интерполирует время пересечения границ. `lap_dashboard.py` выбирает общую траекторию конфигурации и направления, измеряет отдельные круги. `web/apex6.js` связывает результаты по порядку зон.
- `web/coach.js` и `web/approach.js` адаптируют подсказки в режиме скорости. Внутренние номера голосового профиля не служат идентификаторами карты. Проверки — `python -m unittest test_lap_dashboard`, `node test-lift343.cjs`, `node test-apex6.cjs`.

## 3.40.0 · Расширенные каналы и техника

- Этапы 3.29–3.30. adapter.py, format_selector.py, capture.py, replay.py и Android Telemetry → MobileHost → mobile_engine. Режим C, переход на A и раздельная запись исходных пакетов.
- Этапы 3.31–3.36. gt7_extended.py, engineer.py, web/coach.js и web/app.js. Время GT7, поверхности, признаки ABS и TCS, углы и оценка баланса.
- Этапы 3.37–3.40. tyre_life.py, stint.py, gt7_extended.py, engineer.py, lap_dashboard.py и web/apex6.js. Оценка замедления, сравнение тяги, фильтр эталона, разбор круга.
- Проверки в test_extended340.py, test_capture.py, test_formats.py, android/tests, test-pedals340.cjs и test-apex6.cjs. [Отчёт](REPORT-3.40.0.md).

## 3.28.0 · Установка пульта

- `web/install.js`, `web/apex6.js` и `web/manifest.webmanifest` управляют подсказкой установки, проверкой состояния PWA и переходом с локального адреса в APK. `test-install-remote.cjs` проверяет переходы в Chromium и WebKit.
- `RemoteLinkActivity.java` проверяет адрес через `RemoteLink.java`, запрашивает подтверждение и открывает закрытую `PanelActivity.java`. `RemoteShortcut.java` закрепляет отдельную иконку для сервера. Тест адресов в `android/tests/RemoteLinkTest.java`.
- `server.py` проверяет TLS в памяти и отдаёт только публичный DER сопряжённому пульту. Проверка в `test_installation_ca.py`.

## 3.27.0 · Пит-стопы и команды

- `pitstop.py` (PitDisplay), `server.py`, `web/apex6.js` — показатели обслуживания, автоматический переход и возврат на предыдущий экран. Проверки в `test_pit_display.py` и `test-apex6-pit.cjs`.
- `web/app.js`, `web/coach.js`, `test-coach-start.cjs` — готовность основных команд и замена недоступных вариантов. `discord-bot/live.cjs`, `web/road.js`, `discord-bot/test-timing.cjs`, `discord-bot/test-jitter.cjs` — доставка аудио и независимые замеры задержки.
- `android/tests/TelemetryReconnectTest.java` проверяет восстановление приёмника и отмену повторной попытки при остановке.

## Статистика сайта

- `licensing/media/traffic.js` разделяет собственные счётчики и Google Analytics 4. Внешний тег загружается после согласия только на главной и в руководствах, включая Discord. Для анкеты и админки его нет. В события передаются тип действия и адрес страницы с языком без остальных параметров.
- Проверка согласия и кликов без отправки статистики — `node licensing/test-site-analytics.cjs`. Файл подтверждения Search Console хранится только на хостинге. При переносе сохранять его вместе с сайтом.

## Руководства Apex Radio

- Шаблон `licensing/guide.html` и пять файлов `licensing/guides/*.json` содержат версии uk/en для Android, Windows, телеметрии, тренера и анализа круга. Карту путей и общий рендеринг PHP и aiohttp задаёт `licensing/site_search.py`. Блок `#guides` на главной связывает все пять разделов.
- Сборка через `python -B licensing/hosting/build.py`, затем `node licensing/test-guides.cjs` с Playwright и `python -m unittest discover -s licensing`. При изменении маршрутов синхронизировать правила .htaccess, sitemap.xml, llms.txt, публичный index.php и разрешённые пути в traffic.js. В локальном отчёте основные страницы объединены, в GA4 у каждой свой адрес.

## Поиск и описание пит-стопа на сайте

- `licensing/site_search.py` формирует метаданные и карту шестнадцати языковых адресов для PHP и aiohttp. `licensing/hosting/build.py` включает также `robots.txt` и `llms.txt`. После публикации сверять итоговый robots.txt, хостинг дополняет его своими правилами.
- Раздел `#pit-stop` в `licensing/public.html`. Тексты в `licensing/strings.json` сверять с `pitstop.py`, `web/pace-radio.js`, `web/pit.js`, `web/apex6.js`. Контроль через `python -m unittest licensing.test_service` и `node test-pit.cjs`.

## Бета-тестирование

- `licensing/beta.html` и `strings.json` — форма /beta. `admin.html` загружает все страницы /api/beta с авторизацией и строит отчёт. Первая редакция анкеты отделена от новой, у которой в сохранённом массиве после восьми ответов стоит служебная метка v2.
- `licensing/hosting/build.py` встраивает `Beta.php` в оба входных файла. При публикации обновлять публичные index.php, .htaccess и административный index.php. Файлы бета-сборок APK и EXE хранятся отдельно от архива сайта. Вариант для локального запуска — `licensing/service.py`.
- Регистрация /v1/beta-install связывает открытый номер с отпечатком установки. /api/v1/beta проверяет дату и номер, добавляет отзыв и выдаёт продление одной транзакцией SQLite. Номер нельзя использовать как ключ. Клиенты получают подарок через штатную проверку. На Windows и Linux клиент в apex_license.py, на Android — в License.java. Срок пробного режима при регистрации сообщается клиентом. Это идентификация установки, не личности.
- Проверки — `python -m unittest discover -s licensing`, `node licensing/test-beta-report.cjs`, `python -m unittest test_license_client windows.test_desktop`.

## Сайт · Интерактивный пульт

Раздел `#remote-tour` в `licensing/public.html` показывает четыре экрана на синтетических данных. Сценарий и изображения в `licensing/media/tour*`, переводы в `licensing/strings.json`. Проверка — `node licensing/test-tour.cjs`. При обновлении на хостинге сначала загружайте файлы в `media`, затем собранный `index.php`.

## 3.14.1 · Данные пульта

- `adaptive.faster_lap` и `server.py` проверяют смену эталона на следующем круге. `engineer.py` передаёт идентификаторы завершённого круга отдельно от активной сессии. Проверки — `test_best_reference.py`, `test_finish_dashboard.py`, `test-best-reference.cjs` и `test-apex6.cjs`.

После сопряжения web/app.js открывает Apex6 для всех размеров экрана. Скрытые элементы модели гонки служат источниками данных. Фоновый процесс Discord работает без визуального пульта.

- `web/apex6.js` читает модель из `web/race.js`, а управление передаёт существующим обработчикам. `web/remote.js` и `web/remote.css` группируют настройки. `UiLanguage.java` отвечает за выбор языка оболочки Android.
- `lap_dashboard.py` читает геометрию и сохранённые отчёты. В `server.py` зарегистрированы защищённые маршруты `/api/v1/sessions/{id}/dashboard` и `/api/v1/track-map`.
- Проверки выполняют `python -m unittest test_lap_dashboard` и `node test-apex6.cjs` (Chromium и WebKit).

## 3.12.0 · Локальные движки Windows

- windows/ai/ — проверка пакетов, установка и отдельный процесс. windows/ai_http.py — запросы с локального пульта через 127.0.0.1. web/wake.js и web/questions.js — вопросы по удержанию кнопки.
- Android SpeechTuning — фильтр гула перед детектором речи. Проверки в android/tests/SpeechTuningTest.java, test-win-press312.cjs и windows/test_ai_http.py.

## 3.11.0 · Проверка перед загрузкой

- Android — `SpeechProfile.java` оценивает ресурс до установки, `SpeechModel.java` проверяет загрузку, `SpeechTuning.java` и `SpeechInput.java` проверяют скорость декодера и адаптируют порог шума. Вызов через `SpeechCommands.java` разрешён с локального пульта.
- `web/wake.js` показывает результат до загрузки. В браузере `GET /api/v1/voice-profile` возвращает оценку сервера подготовки из `voice_assets.py`. В Android профиль запрашивается через WebMessagePort. Словарь в `web/voice-commands.js` уточняет только вопросы.
- Проверки — `node test-profile311.cjs`, `node test-dictionary311.cjs`, `python -m unittest test_voice_assets`, JVM-тесты `android/tests/SpeechProfileTest.java` и `android/tests/SpeechTuningTest.java`. Модели и аудиопробы в Git не включать.

## 3.10.0 · Запросы во время гонки

- `web/voice-commands.js` разбирает вопросы и выбирает данные из эталона, отчёта поворотов, стратегии и текущего комплекта шин. `web/questions.js` хранит временную коррекцию и режим тишины. `web/app.js` применяет их до запуска звука. `web/strategy-view.js` выбирает план по актуальной версии расчёта.
- `voice_assets.py` проверяет коды запросов для Discord. `web/answers.js`, `answers.py` и `server.py` формируют ответы на трёх языках.
- Проверки — `node test-pilot310.cjs`, `node test-controls310.cjs`, `node test-strategy-view.cjs`, `python -m unittest test_questions test_voice_assets test_english`.

## 3.9.0 · Голосовое управление

- `SpeechCommands.java`, `SpeechModel.java`, `SpeechInput.java` и `CallPattern.java` в Android отвечают за локальную модель, микрофон, паузы, ограничение нагрузки и короткие акустические образцы. Для собственного сервера на телефоне связь с WebView идёт через WebMessagePort только на адресе локального пульта.
- `web/voice-setup.js`, `web/call-pattern.js`, `web/wake.js` и `web/wake-input.js` управляют именем, обучением и активацией. Эталон открывает окно вопроса. Сырые записи не сохраняются. Серверы Windows и Linux по явному действию устанавливают проверенные файлы браузерной версии Vosk через `voice_assets.py` в DATA/wake. В браузере обучение текстовое.
- `web/voice-commands.js` и `web/questions.js` отвечают за разбор фразы, команды, ответы по актуальным данным и упражнение на три проезда. В Discord с удалённым пультом передаётся только разрешённый код и идентификатор заезда, одноразово для действующего подключения. Время хранения кода ограничено 800 мс.
- Проверки — `test_voice_assets.py`, `test-voice-setup.cjs`, `test-voice-commands.cjs`, `test-wake.cjs`, `test-questions.cjs`, `test-portrait.cjs` и `test-timing239.cjs --recordings`. Браузерные тесты с подставленными результатами распознавания проверять отдельно от нативной обработки WAV и службы микрофона Android.

## 3.0.0 · Баланс радио и персональные рекомендации

- `web/coach.js` рассчитывает моменты команд. `web/race-director.js` учитывает занятость голосового канала и свежесть связи только для вторичных сообщений. Состояние сбрасывается при смене заезда. Счётчики Discord приходят из `web/discord.js` и `android/discord/mobile-panel.js`.
- `pilot_history.py` выбирает сопоставимые круги, `pilot_duel.py` выравнивает их по пути и ищет повторяющиеся потери. В `web/pilot.js` доступны карта, проигрывание и гараж. Данные запрашиваются через `/api/v1/garage` и `/api/v1/sessions/{sid}/pilot?a=...&b=...`.
- `web/pace-radio.js` после завершения итоговой фразы запрашивает `/api/v1/audio/finish-review`. Сервер проверяет завершённый заезд до и после расчёта. `finish_review.py` выбирает одну задачу. Личный архив остаётся на устройстве.
- Проверки — `node test-race-director.cjs`, `node test-timing239.cjs --recordings` (локальные записи), `node test-pace-radio.cjs`, `node test-duel.cjs`, `python -m unittest test_pilot_duel test_finish_review`. При проверке Discord отличать оценку начала фразы от звука, услышанного на консоли.

## 2.38.0 · Персональные тренировки

- web/coach.js и web/approach.js ведут статистику поворотов и одну цель. web/race-tools.js фильтрует прогноз, сравнивает стратегии и рассчитывает отрыв. web/app.js проверяет длительность реплик в общей очереди. Проверки — test-habits.cjs и test-race-tools.cjs.
- pilot_profile.py, pilot_history.py, pilot_program.py и web/pilot.js показывают рейтинг и динамику для сопоставимых заездов. Новых таблиц нет.
- licensing/lightbox.html встраивается в главную и инструкцию Discord через licensing/service.py и licensing/hosting/build.py. На хостинг публикуется собранный публичный index.php.

## 2.28.0 · Пилотаж

- pilot_metrics.py проверяет непрерывность, измеряет педали и совмещает участки. pilot_profile.py рассчитывает относительные оценки. pilot_program.py восстанавливает прогресс по записям. pilot_history.py читает SQLite в режиме только чтения. GET /api/v1/sessions/{id}/pilot запускает разбор вне активной езды.
- web/pilot.js показывает профиль, карту и экспорт. web/pace-radio.js собирает подтверждённые времена и через web/app.js передаёт сводки в общую очередь. Проверки — test_pilot_metrics.py, test_pilot_profile.py, test_pilot_history.py, test-pilot.cjs и test-pace-radio.cjs.

## 2.18.0 · Дистанция до финиша

- web/finish-distance.js объединяет лимит кругов из GT7, ручную дистанцию и часы web/strategy-live.js. Пульт и вопросы используют одну оценку. web/app.js проверяет свободное время и приоритет команд. На Android без панели резервный вариант в Coach.java работает по точной дистанции.
- Проверки запускаются через Node.js — test-finish-distance.cjs, test-finish-radio.cjs, test-strategy-live.cjs, test-questions.cjs и test-dashboard-browser.cjs.

## 2.16.0 · Формат записи и остановка

- storage.Store пишет блоки sample_codec в существующей очереди SQLite. samples.id, seq и lid сохраняются. Данные первого кадра содержат блок ARZ1, остальные кадры ссылаются на него через ARP1. Блок не пересекает границы круга или транзакции. Чтение проходит через Store.rows или sample_codec.samples.
- scripts/compact_races.py создаёт отдельную проверенную базу, с --legacy возвращает JSON формата 2. Проверки — test_sample_codec.py, test_history.py, test_data_usage.py и loadtest.py.
- Стандартное время удержания 5 секунд задано в debrief.BrakeHold и web/plan.js. Ручные настройки хранятся в brake-hold.json.

## 2.15.0 · Прогнозы инженера

- engineer.py формирует запас в полных кругах по расходу и резерву. Для выбранного плана web/strategy-live.js проверяет дистанцию, сценарий финиша и остановку с заправкой. web/app.js воспроизводит короткие фразы radio.py на прямой. web/questions.js передаёт запас в ответ на вопрос об остатке.
- tyre_life.py собирает серию кругов. pace_trend.py проверяет устойчивость изменения темпа, stint.py ограничивает предупреждения по комплекту шин. Проверки в test_pace_trend.py, test_tyre_life.py, test_fuel_strategy.py и test-strategy-live.cjs.
- `licensing/hosting/build.py` собирает отдельные архивы сайта, админки и закрытого кода. `index.tpl` разделяет маршруты. В `licensing/hosting` обработчик `api.php` вызывает `Licenses.php`, `Auth.php` и `Traffic.php` для двух SQLite на хостинге. Проверки совместимости — `licensing/test_hosting.py`.
- licensing/public.html и licensing/strings.json содержат навигацию и примеры упражнений на двух языках. Миниатюры хранятся в licensing/media.

## 2.14.3 · Звук при заблокированном экране

- На Android порт из `discord-bot/runner/tap.cjs` передаётся в Worker из `android/discord/mobile-panel.js`. Через локальный мост `mobile_engine.py` кадры поступают в `discord-bot/live.cjs`. Последние восемь счётчиков ApexBackground показывают перегрузку сокета, опоздание, приём, отправку речи, потери, разрывы, отмены и максимальный интервал отправки речи в мс. Они не измеряют воспроизведение на PS5.
- Проверки транспорта — `node --test android/discord/background.test.cjs discord-bot/test-jitter.cjs`. Для проверки звука на консоли запустить отложенную пробу на пульте, заблокировать Android, затем проверить команды в заезде.
- `licensing/service.py` выбирает язык публичных страниц по параметру lang, сохранённому выбору и Accept-Language. Разделы #android используют `licensing/media/android-voice.webp`.

## 2.14.1 · Фоновая работа Android

RaceService удерживает локальную сессию RacePanel.java между окнами и привязку процесса BotService через MobileHost. В android/discord/mobile-panel.js находятся восстановление канала, фоновая диагностика и отложенная проверка звука. Проверки выполняются командой node --test android/discord/background.test.cjs android/discord/test.cjs. Счётчики ApexBackground показывают стадию подключения, состояние Web Audio, полученные кадры, отправленные блоки PCM, блоки со звуком и признак активного тренера. Поле udp показывает число кадров на входе службы до передачи в Python. Они не измеряют задержку воспроизведения на консоли.

## 2.13.0 · Навигация Android и доступ к панели Linux

В Android общий компонент ModeBar.java встроен в MainActivity и PanelActivity вне области прокрутки. В linux-control/control.py метод Access.change_password меняет пароль через POST /api/password. Тесты смены и отзыва сессий находятся в linux-control/test_control.py.

## 2.12.0 · Локальная панель Linux

[linux-control](linux-control/README.md) работает отдельной пользовательской службой systemd. control.py обслуживает вход, проверку адреса, сессии, состояние Docker и статистику SQLite. В web лежит панель UA/EN. Проверки выполняются командой python -B linux-control/test_control.py. Приложение Android и установщик Windows выпускаются отдельно.

## 2.11.0 · Android beta

[Сборка и запуск](android/README.md). Android объединяет фоновый приёмник с общим веб-пультом. В android/app/src/main/java/com/apexradio/gt7 находятся PanelActivity (WebView, сессия, файлы), MobileHost (передача кадров), SpeechBridge (Android TTS) и BotService (отдельный процесс Discord). В android/app/src/main/python находятся mobile_engine.py (сервер и запись), mobile_boot.py (распаковка и запуск) и mobile_voice.py (реплики). В android/discord находятся мобильный аудиовыход, отдельная точка запуска Node Mobile (launcher.c) и автономные проверки. Сборка использует android/build.py, stage.py и Gradle. Проверки описаны в android/README.md.

## 2.10.0 · Android beta

[android/README.md](android/README.md) описывает сборку, тесты и ограничения APK. В android/app/src/main/java/com/apexradio/gt7 находятся MainActivity (управление), RaceService (фоновая служба), Telemetry (DDP, UDP A), Coach (локальные эталоны), Voice (короткие записи и Android TTS) и License (ручной код через действующий сервис). JVM-тесты лежат в android/tests. Установки Android не входят в статистику Windows.

## 2.9.0 · Назначение лицензий

В licensing/admin.html форма отправляет срок и идентификатор версии строки в закрытый POST /api/windows/grant. licensing/service.py связывает windows_grants с выбранным профилем. windows/desktop.py получает номер назначения через /v1/windows, проверяет лицензию через штатный Entitlement и сообщает windows/Apex.cs о необходимости обновить окно. Проверки — licensing/test_service.py.

Голосовой помощник для Gran Turismo 7. PS5 передаёт состояние машины, минисервер записывает заезд и готовит голос, момент воспроизведения подсказок определяет активный клиент на телефоне или минисервере. Управление остаётся у пилота.

## 2.8.0 · Список установок

Закрытый маршрут /api/windows возвращает страницы по 20 профилей. С версии 2.8.0 windows/desktop.py передаёт дату первой установки из license-start. Для старых профилей показана дата первого отчёта. Проверки в licensing/test_service.py и windows/test_desktop.py.

## 2.7.0 · Установки Windows

windows/Apex.cs и windows/desktop.py передают состояние установленного сервера на /v1/windows. apex_license.py добавляет идентификатор профиля к штатной проверке. В licensing/service.py таблица windows_installs хранит хеш идентификатора и последнее состояние. Панель licensing/admin.html читает итоги через закрытый /api/analytics.

## 2.6.0 · Английский язык

- README.en.md, docs/windows/README.en.md, docs/en/Linux.md и docs/en/Discord.md связаны с английским сайтом. Иллюстрации Windows лежат в docs/en/windows.
- web/en.js и web/locale.js отвечают за интерфейс пульта. windows/UiLanguage.cs сохраняет независимый выбор языка сервера.
- english.py переводит фразы гонки перед синтезом. speech.py использует общую модель LibriTTS-R для Alex, Sam и Jordan. Проверки — test_english.py и test-en-panel.cjs.

## Руководства по установке Windows

[Русская инструкция](docs/windows/README.ru.md) и [украинская инструкция](docs/uk/Windows-Native.md) используют общие снимки окон в `docs/windows/`. На иллюстрациях применяются только тестовые адреса и код.

## Посещаемость сайта

[Сбор событий](licensing/media/traffic.js) на главной и в руководствах, включая Discord отправляет события на публичный POST /api/visit. SiteTraffic в licensing/service.py ведёт отдельную data/traffic.sqlite3. GET /api/analytics доступен в админке лицензий только с действующей сессией. Проверка — python -m unittest licensing.test_service.

## 2.3.0 · Выдача и проверка лицензий

Выбор платформ и инструкция Android — licensing/public.html (#platforms, #android), licensing/discord.html (#android), переводы в licensing/strings.json. Карточки используют licensing/media/platform-*.webp из списка разрешённых файлов licensing/service.py.

[licensing/](licensing/README.md) — изолированный контейнер выдачи, два HTTP-приложения на разных портах, отдельная SQLite. Маршрут /chat читает адрес группы Telegram из /data/telegram-chat при каждом переходе. Страницы public.html, discord.html и admin.html работают на украинском и английском языках. Параметр lang=en открывает английскую версию. Главная страница использует строки strings.json, примеры речи, иллюстрацию и снимок пульта из media/, статистику /v1/stats. apex_license.py отсчитывает 30 суток пробного периода по UTC и при обновлении пересчитывает срок старых пробных установок. Файл хранит состояние установки для server.py и оболочки Windows. Дата установки записывается в windows/Setup.cs. В windows/host.py локальный запрос unpair-request отзывает сессии пультов через server.py без сброса Discord. web/install.js предлагает установку из раздела заезда. Проверки — test_unpair.py и windows/Smoke.cs. Пульт обращается к локальному API после сопряжения. Проверки — test_license_client.py, licensing/test_service.py, test-license.cjs --browser, windows/Smoke.cs.

## 2.2.0 · Запуск и остановка Windows

В `windows/Apex.cs` кнопка и меню трея вызывают `ToggleServer`. Файл `server-stopped` в профиле Apex Radio отключает автоматический поиск до ручного запуска. В `windows/Smoke.cs` проверяются остановка и запрет автоматического перезапуска. [Подключение Discord](docs/Discord-Setup.ru.md).

## 2.1.0 · Обновление из меню Windows

`windows/build.py` создаёт полный установщик и компактный пакет. `windows/updates.py` сопоставляет SHA-256 локального списка компонентов с именем пакета и проверяет файлы. `windows/Setup.cs` проверяет копии компонентов в новой папке перед заменой программы. Тесты — `windows/test_desktop.py`.

## 2.0.0 · Windows x64

`windows/Setup.cs` устанавливает и обновляет файлы для одного пользователя. `windows/Apex.cs` управляет треем, жизненным циклом дочерних процессов и пультом. `desktop.py` выдаёт QR и код, `discovery.py` выбирает PS5 по DDP и сетевой интерфейс, `host.py` запускает общее приложение aiohttp с корректным завершением через канал родителя. `voices.py` загружает модели, `listen.py` проверяет звук. Профиль `relay.py` защищён DPAPI, запуск Node через `discord-bot/windows.cjs`. `updates.py` проверяет GitHub Releases. [Сборка, тесты и ограничения](docs/Windows-QA.md). Пути Linux и компоновка сервисов сохранены.

## 1.54.0 · Установка из архива

[Задание](CODEX-LOCAL-QA.md) и [результаты проверки](docs/uk/Local-QA.md). Для Linux точка входа `deploy/easy-linux.sh`, для Windows — `Start-Windows.cmd` и `deploy/start-wsl.sh`. Проверки локального Docker, принадлежности контейнера, адресов и портов находятся в `deploy/preflight.py`. [Предыдущий README](README.ru.md) сохранён на русском.

## 1.53.0 · Таймер разбора

Вкладка тренера в `web/plan.js` читает `holdSeconds` из снимка и сохраняет настройку через `POST /api/v1/hold-time`. Файл `brake-hold.json` находится в каталоге данных и удаляется при полном сбросе.

## 1.52.0 · Разбор поворотов на остановке

Модуль `debrief.py` отслеживает непрерывное удержание тормоза по времени телеметрии. `server.py` проверяет актуальность остановки перед чтением и после синтеза каждой фразы в `audio/debrief`. Плеер `web/app.js` прекращает воспроизведение на первом кадре движения. Тесты находятся в `test_debrief.py` и `test-callouts.cjs`.

## 1.51.0 · Тренировка по плану

Из разбора заезда `driver_review.comparable` модуль `exercises.py` выбирает цели и фиксирует эталонные интервалы. `server.py` связывает план с профилем тренера и ставит оценку круга в фоновую задачу после записи времени в SQLite. Прогресс хранится в `exercise-plans.json` в каталоге данных и удаляется при полной очистке.

`web/plan.js` и `web/plan.css` управляют планом в истории и на вкладке тренера через `/api/v1/exercise`. Снимок гонки содержит поле `exercise`. Плеер в `web/app.js` запрашивает `audio/exercise` для текущей версии задания. Проверки находятся в `test_exercises.py`, `test-plan.cjs` и `test-callouts.cjs`.

## 1.50.4 · Педали, споттер и запись радио в MP3

В race_position.py подтверждается текущее место. За расписание реплик отвечают web/coach.js, web/app.js и web/road.js. В discord_control.py и web/discord.js хранится и меняется настройка записи без перезапуска голоса.

В режиме серверного проигрывателя web/race-recorder.js подключает web/pcm-worklet.js к итоговому миксу. web/mp3-worker.js кодирует его с помощью web/lame.js. Модуль race_audio.py принимает блоки только от доверенного проигрывателя и хранит их в DATA/race-audio. История использует web/recordings.js и web/recordings.css. Полная очистка и учёт размера находятся в data_usage.py. Проверки включают test_race_audio.py, test-mp3.cjs, test-recordings.cjs и test-callouts.cjs.

## 1.50.3 · Команды педалей, время круга и позиция

В engineer.py проверяется наличие дистанции гонки перед объявлением решётки. В server.py формируются короткие фразы, в speech.py регулируется темп украинских голосов. В web/road.js проверяется запас времени до следующей зоны педалей, в web/app.js — актуальность места и результата. Проверки включают test_position.py, test_voice_tempo.py и node test-callouts.cjs --browser.

## 1.50.2 · Восстановление связи и смена автомобиля

После временной ошибки при запуске пульт повторяет подключение с интервалом от 1 до 15 секунд. При ответах 401 и 403 требуется сопряжение. Если открытое соединение WebSocket не получает сообщений шесть секунд, пульт создаёт новое и игнорирует устаревшие сообщения старого.

При смене машины на паузе сервер скрывает данные прежнего заезда и блокирует запись чужих настроек шин. Экспорт включает профили экрана, рацию и фоновый звук. Импорт поддерживает старые файлы с языком, громкостью и фильтром.

Проверки в test-reconnect.cjs --browser и test_frozen.py охватывают восстановление, повторное сопряжение, перенос настроек и смену машины.

## 1.50.1 · Проверка перед стартом

На выходе из поворота сокращено ожидание команды газа при признаках раннего разгона. При сильном торможении команда блокируется. В повторе двух записей при задержке 180 мс и трёх вариантах выбора кадров опоздания газа сократились с 12 до 7, полного газа с 5 до 3. Реальная задержка PS5 зависит от голосового канала и реакции пилота.

Панель учитывает время запуска и отмену команд Discord, отличает сброс газа от ускорения. Исправлены обработка быстрых нажатий тренера, откат непринятых настроек, прерывание пробы голоса и смена машины при работе с профилем. Старые разборы используют автомобиль своей сессии без перезаписи базы.

Браузерная проверка в scripts/test.sh --portrait включает микшер, пульт Discord, профили и историю заездов.

## 1.50.0 · Разбор пилота и программа тренировки

driver_review.py рассчитывает темп по всем candidate заезда, цели по разборам последних 50 чистых кругов. Поле driver_review добавлено в первую строку /laps, интерфейс driverSummary в web/app.js.

## 1.49.0 · Режимы заезда и личные профили

web/presets.js использует проверенное имя конфигурации трассы и ID автомобиля. hc80.pairs.v1 участвует в экспорте, импорте и очистке устройства.

## 1.48.0 · Звук каждой роли

web/panel.js и web/discord.js управляют микшером web/app.js, discord_control.py защищает работающего тренера от перезапуска.

## 1.47.0 · Траектория на входе, в апексе и на выходе

corners.py измеряет по три точки для каждой доступной фазы. corner_advice.py требует согласованного отклонения 1,2–3 м и трёх сопоставимых прохождений. web/approach.js запрашивает локальные RU/UK клипы через radio.LINES. Подсказка относится к эталону и не подтверждает свободное место рядом.

## 1.46.0 · Прогноз превышения скорости на входе

Driver.plan в web/coach.js рассчитывает скорость на входе по доступной дистанции и замедлению. TrackGuide оставляет не менее 550 мс после предупреждения до основной команды. На двух записях остаточный риск не достиг порога. Вызов проверен на моделируемом превышении.

## 1.45.0 · Реакция пилота в каждом повороте

web/coach.js хранит замеры отдельно для зоны и педали. scripts/check-pedals.cjs сравнивает расчётное начало звука с нажатием педали в трёх фазах прореживания кадров. На двух записях число опозданий газа сократилось с 8 до 5. При задержке 330 мс остались два эпизода с сильным торможением.

## 1.44.0 · Apex Radio

- Пульт открывается в web/app.js. Для группировки web/panel.js переносит существующие элементы и возвращает их при закрытии. web/remote.js добавляет поиск, пиктограммы и классы Bootstrap. Оформление в web/remote.css действует только на пульт и фирменный знак.
- web/bootstrap.css содержит выбранные компоненты Bootstrap 5.3.3 с лицензией MIT. Для сборки установите bootstrap@5.3.3 и sass@1.83.4 в runtime/ui44 и выполните из корня проекта команду ниже. Сеть при работе пульта не требуется для загрузки библиотеки.
- Регрессии мобильного интерфейса проверяются в test-portrait.cjs, test-dashboard-browser.cjs и test-discord-control.cjs с флагом --browser.

    node scripts/build-controls.cjs

## 1.43.0 · Маршрутизация речи

- `race_position.py` фильтрует изменения места. `engineer.py` формирует события grid, position и coach_tip. Переводы находятся в `ukrainian.py`.
- `web/discord.js` создаёт блок ролей до запуска `web/app.js`. Локальные предпочтения отделены от конфигурации `discord_control.py`. Проигрыватель `discord-bot/runner/runner.cjs` применяет переключатели без перезапуска звука.
- `web/app.js` выбирает голос для клипов и отправляет карту roles через WebSocket. `server.py` проверяет карту, группирует синтез по голосам и сохраняет визуальное место при выключенном споттере. `web/road.js` проверяет свободное время и актуальность.
- Проверки в `test_roles.py`, `test_position.py`, `test_discord_control.py`, `test-portrait.cjs`, `test-discord-control.cjs`, `discord-bot/runner/test.cjs`.

## 1.42.0 · Сцепление по осям

- tyre_life.py сопоставляет пространственные зоны и оценивает тенденцию. stint.py передаёт condition и ограничивает повторы. server.py отменяет устаревшие сообщения по revision. Изменения схемы SQLite нет.
- web/coach.js применяет индекс в режиме скорости. web/approach.js учитывает его при выборе советов. web/weather.js синхронизирует покрытие с серверным плеером через web/app.js. web/race.js и web/pit.js выводят показатели.
- strategy.grip_horizon проверяет пригодность прогноза. engineer.py пересматривает заправку при пересечении линии. planner.py и web/strategy-live.js учитывают окно обслуживания.
- Проверки находятся в test_tyre_life.py, test_stint_condition.py, test_fuel_strategy.py, test_planner.py, test-adaptive.cjs, test-strategy-live.cjs, test-wheels.cjs и test-dashboard-browser.cjs.

## 1.41.0 · Связки поворотов

- optimal._groups разбивает последовательность зон на непересекающиеся блоки. optimal.build отдаёт sections и chains с номерами первой и последней зоны, временем, эталоном и резервом в миллисекундах.
- web/coach.js фиксирует источник перед связкой, корректирует педали и измеряет общую дельту. web/app.js и web/race.js выводят цель и зоны.
- corners.py сверяет фактическое время по тем же границам, corner_advice.py проверяет суммарную потерю перед индивидуальным советом. server.py публикует расчёт из lap_reviews в истории. web/approach.js и web/corner-view.js показывают разбор.
- Регрессии находятся в test_optimal.py, test_corner_advice.py и test-adaptive.cjs. Схема базы и формат старых записей сохранены.

## 1.40.0 · Поправка Discord и анализ

- Поток измерений проходит через AudioPump в discord-bot/live.cjs, runner/runner.cjs и RadioRoad.sync в web/road.js. Пульт web/discord.js меняет параметры через discord_control.py. Проверки в test-engineer40.cjs и тестах Discord.
- web/coach.js разделяет измерения реакции на пять действий. web/app.js отменяет устаревшие команды до старта звука. RadioRoad.forecast и engineer.py дают прогноз по оставшейся части эталона.
- corner_advice.py читает совместимые lap_reviews и формирует training_plan. web/corner-view.js и история кругов показывают цель. Изменения схемы SQLite нет.
- web/strategy-live.js проверяет дефицит топлива, race_position.py обрабатывает подтверждённое изменение места на последнем круге.

## 1.39.2 · Автомобиль и трасса

adaptive.choose сверяет идентификатор автомобиля, конфигурацию и траекторию. server.py возвращает контекст тренировки через sid, lid, car и trackId. optimal.build дополнительно проверяет конфигурацию и направление по lap_meta. web/app.js и web/approach.js отбрасывают устаревшие подсказки при смене контекста. Регрессии в test_adaptive.py, test_review_api.py, test_optimal.py и test-portrait.cjs.

## 1.39.1 · Голос и результат поворота

web/app.js и web/discord.js отправляют отдельное изменение голоса в discord_control.py. discord-bot/runner/runner.cjs откладывает смену во время движения. web/approach.js показывает данные предыдущего круга и готовит совет. web/coach.js измеряет текущий участок и озвучивает разницу на выходе.

## 1.39.0 · Гоночный инженер через Discord на PS5

Телефон управляет звуком через web/discord.js и защищённый /api/v1/discord в discord_control.py. Серверный клиент discord-bot/runner запускает web/app.js, web/coach.js и Web Audio в отдельном Chromium. Модуль tap.cjs передаёт монофонические кадры 48 кГц по 20 мс. В discord-bot/live.cjs бот проверяет канал и присутствие владельца, кодирует Opus и отправляет звук. Секреты сервиса и Discord раздельны. Подсказки для экрана приходят через relayCue в server.py. Проверки описаны в [инструкции](discord-bot/README.md).

## 1.38.1 · Команды на выходе из поворота

В web/coach.js Driver.gasLead хранит поправку для следующего круга, а TrackGuide.process распределяет время между отпусканием тормоза и разгоном. В web/app.js speak проверяет состояние педалей после ожидания канала. Регрессионные тесты находятся в test-pedals311.cjs.

## 1.36.0 · Эффект рации

web/coach.js в Driver.measure сравнивает поворот с эталоном, Driver.plan применяет поправку к следующему кругу. web/app.js сбрасывает результаты при смене шин и режима. Проверки в test-adaptive.cjs.

personal.entry_line и adaptive.read_guide задают подсказки «Правый 90» для старых и новых профилей. speech.cue_name отделяет записи entry37 от прежних файлов. web/coach.js резервирует время для предупреждения о длинном торможении.

createRadioEffect в web/radio.js обрабатывает речь до регулятора громкости. web/app.js выбирает путь для речи и отдельных сигналов. test-radio.cjs проверяет отключение шума при прерывании, test-portrait.cjs проверяет управление в настройках.

## 1.35.0 · Украинская озвучка

uk_speech.py готовит только произносимый текст, ставит ударения и регулирует паузы. speech.py использует отдельную обработку для украинских моделей и адаптированных голосов. prepare_voices.py создаёт файлы cue-uk35*.wav. server.py и adaptive.py выбирают их через cue_name. Регрессия покрыта test_uk_speech.py.

## 1.34.0 · Голос при заблокированном экране

web/radio.js управляет медиасеансом и кнопками воспроизведения. web/app.js отвечает за условия фоновой работы, переподключение и синхронизацию по кадрам. web/race.js пропускает предупреждения о температуре при разрешённом фоновом звуке. Проверки находятся в test-radio.cjs и test-portrait.cjs.

## 1.33.0 · Полная очистка данных

Полный сброс в web/data-usage.js вызывает POST /api/v1/data-usage. diagnostics.py проверяет фразу, server.py освобождает кэши, storage.py ждёт завершения очереди записи, data_usage.py удаляет содержимое рабочих таблиц и файлы пользователя. Сценарии защиты проверяют test_usage_http.py, test_data_usage.py и test-data-usage.cjs.

## 1.32.0 · Данные и память

web/data-usage.js и web/data-usage.css отвечают за раздел в настройках заезда. diagnostics.py обслуживает защищённые GET и POST /api/v1/data-usage. data_usage.py считает размеры и удаляет данные выбранной категории. Проверки находятся в test_data_usage.py, test_usage_http.py и test-data-usage.cjs.

## 1.31.1 · Стабильность и команды тренера

frozen.py отличает замершую физику от движения. server.py восстанавливает итог после перезапуска, web/app.js продолжает отчёт на паузе. speech.py освобождает память синтеза. Повтор педалей описан в [отчёте](REPORT-1.31.1.md).

## 1.31.0 · Адаптивная приборная панель

Один экран автоматически меняет центральную карточку при подходе к повороту, команде тренера, въезде в боксы и выезде. При потере связи приборы гаснут. Меню, пауза и финиш имеют отдельные сводки. Кнопка «?» открывает вопросы инженеру. Время, скорость, передача и педали остаются на месте.

Для включения нажмите ☰ → «Заезд» → «Панель» → «Адаптивная». «Автоконтекст» включён по умолчанию. Его отключение оставляет сводку и срочные предупреждения. Стрелка означает сторону, «≈» показывает оценку дистанции, знак минус у дельты означает выигрыш. Нажмите карточку для подробностей. Выбор «Классическая» возвращает прежнее оформление без перезапуска. До проверки на физическом телефоне исходное оформление сохранено по умолчанию.

web/race-model.js формирует показания, web/race-context.js определяет состояние, web/dashboard.js переключает расположение приборов в web/race.js. Проверки находятся в test-race-context.cjs и test-dashboard-browser.cjs.

Реализация и проверки перечислены в [отчёте](REPORT-1.31.0.md).

## 1.30.0 · Голосовое обращение к инженеру

Вопрос можно начать словами «Инженер» или «Інженере». Распознавание работает на устройстве. Во время речи помощника входящий звук отбрасывается. Ответ уступает командам педалей. [Настройка голосового обращения](https://github.com/triooleg/gt7/blob/v1.30.0/WAKE.md).

Включите голос по HTTPS, откройте «Заезд» → «Спросить инженера» → «Включить вопросы» → «Слушать обращение». Разрешите микрофон. Пока режим включён, микрофон работает постоянно, аудиозапись не сохраняется. При скрытии приложения или снятии флажка микрофон выключается.

Реализация и проверки перечислены в [отчёте](REPORT-1.30.0.md).

## 1.29.0 · Профили экрана, диагностика и демо

Доступны режимы «Тренировка», «Выносливость» и «Инженер» с отдельными языком, карточками, уровнем речи и частотой фоновых сводок. В режиме «Инженер» голос по умолчанию отключён. Диагностика показывает доступные поля, ревизию, причины пропусков и задержки. Демо запускается отдельно от данных PS5.

В настройках выберите профиль или нажмите «Сбросить вид экрана». Параметры гонки сохраняются. Демонстрацию можно закрыть в любой момент.

Реализация и проверки перечислены в [отчёте](REPORT-1.29.0.md).

## 1.28.0 · Библиотека эталонов и карта потерь

В анализе можно загрузить совместимый круг для сравнения, проверить предварительный просмотр и вернуться к предыдущему эталону. На карте потери по участку синхронизированы со скоростью, педалями и передачей. Есть сравнение 3, 5 или 10 заездов и обезличенные отчёты CSV и JSON.

Откройте «История» → «Анализ» → «Библиотека эталонов» по HTTPS. Верните прежний B или удалите набор. Исходные круги сохранятся.

Реализация и проверки перечислены в [отчёте](REPORT-1.28.0.md).

## 1.27.0 · Подсказка об объёме дозаправки

При въезде в боксы помощник запоминает активную ревизию плана. Он различает целевой уровень в баке и количество, которое нужно добавить. После обслуживания карточка показывает фактическое пополнение и отклонение от цели.

В расширенной стратегии откройте «Пит-лейн и обслуживание», переключите «Подсказать уровень и объём при въезде» и примените настройки.

Реализация и проверки перечислены в [отчёте](REPORT-1.27.0.md).

## 1.26.0 · Прогноз темпа и цена экономии

В расширенной стратегии можно сравнить потерю темпа при экономии с дополнительным пит-стопом. Прогноз учитывает возраст шин, когда два и более отрезка позволяют проверить его на более поздних данных. При нехватке истории остаётся модель постоянного темпа.

В настройках расширенной стратегии снимите флажок «Учитывать темп по возрасту шин и цену экономии» и примените настройки для возврата.

Реализация и проверки перечислены в [отчёте](REPORT-1.26.0.md).

## 1.25.0 · Профили машины и подсказка переключения

Машина, коробка, двигатель, направление, покрытие, состав, множители и вариант настроек разделяют наблюдения. В профиле можно отметить и исключить круги, удалить профиль без удаления истории и задать обороты вручную. Сигнал переключения уступает педалям.

В меню «Заезд» откройте «Профиль машины и разгон». Отдельно отключаются «Использовать профиль» и «Сигнал переключения».

Реализация и проверки перечислены в [отчёте](REPORT-1.25.0.md).

## 1.24.0 · Персональная тренировка поворотов

Тренер выбирает устойчивую потерю на сопоставимых кругах и предлагает три попытки. В выбранной зоне доступны голос, три сигнала перед торможением или тишина. Передача и скорость входа показываются при наличии наблюдений.

В «Разборе поворотов» включите «Персональную тренировку». Выключение возвращает обычные команды.

Реализация и проверки перечислены в [отчёте](REPORT-1.24.0.md).

## 1.23.0 · Вопросы гоночному инженеру

На вкладке «Заезд» можно задать вопрос кнопкой, текстом или с микрофона на русском и украинском. Ответ рассчитывается на телефоне по текущему кадру. Минисервер получает код фиксированной фразы и число для синтеза. Вопросы не меняют настройки гонки.

«Заезд» → «Спросить инженера» → «Включить вопросы». Микрофон требует HTTPS и поддержки браузером. Для отключения снимите флажок.

Реализация и проверки перечислены в [отчёте](REPORT-1.23.0.md).

## 1.22.0 · Тренер экономии топлива

Телефон сравнивает чистый круг с целью на его старте, показывает бюджет до заправки или финиша, остаток и риск. Цель не меняет выбранный план. Без подтверждения литров расчёт идёт в процентах бака.

В панели топлива нажмите «Тренировать экономию». Повторное нажатие выключает режим.

Реализация и проверки перечислены в [отчёте](REPORT-1.22.0.md).

## 1.21.0 · Единый план для экрана и речи

Планировщик рассчитывает варианты, а телефон связывает выбранную карточку, пит-окно и голос с одной ревизией заезда. При смене плана ожидающие старые фразы снимаются. Критический остаток проверяется независимо.

Снимите флажок «Расширенная стратегия», чтобы вернуться к обычному прогнозу.

Реализация и проверки перечислены в [отчёте](REPORT-1.21.0.md).

## Тренер и голосовые окна 1.20.0

server.py закрепляет профиль в пределах сессии и режима. web/coach.js учитывает выезд из боксов, web/road.js проверяет кривизну и запас времени на всю фразу. web/app.js разрешает провал газа до 170 мс только для уже начатого сообщения. Журнал corner хранит состав выбранной фразы в parts (1 — время, 2 — разница, 4 — совет), значения turn_ms, delta_ms и код tip. Фаза end подтверждает завершение воспроизведения в браузере. scripts/replay-coach.cjs проверяет команды на частной записи отдельно от браузерной очереди.

web/coach.js проверяет движение и раздельно измеряет три реакции. web/road.js оценивает время до следующей зоны и кривизну участка. Предупреждение «Длинное торможение» планирует только web/coach.js по времени до команды педали. web/app.js заранее загружает tiplong и проверяет доступность канала. Проверки в test-adaptive.cjs и test-approach.cjs. web/approach.js сверяет отчёт предыдущего круга с текущим профилем, при необходимости измеряет прохождение локально. web/app.js загружает звук и выбирает фрагменты с учётом их длительности. radio.py и ukrainian.py задают фразы. server.py сохраняет право воспроизведения финишного результата при переходе в меню.

Проверки включают test-adaptive.cjs, test-approach.cjs и test-portrait.cjs. Для частной записи используется `node scripts/replay-coach.cjs session.json guide.json durations.json`. На вход подаются JSON экспорта с samples, эталон и длительности клипов в секундах по ключам команд. Необязательное поле reports содержит длительности отчётов о кругах. Модель выбирает каждый третий кадр с тремя фазами, задержка задаётся через REPLAY_AGE в мс. Прогон не измеряет физическую задержку динамика.

## Сравнение стратегий 1.18.0

web/strategy-view.js. В настройках гонки и в окне топлива доступны пояснения планов A, B и C на двух языках. Карточки сравнивают пит-стопы с планом A и показывают разницу времени только при наличии рейтинга для одного сценария и дистанции.

На первом круге инженер один раз называет подтверждённое место на решётке. Статистика темпа и топлива звучит на прямых с интервалом от 35 секунд. При привязке к эталону тренер проверяет геометрию впереди и резервирует время для команд. До привязки ориентируется на последние две секунды движения. Сброс газа и торможение прерывают сводку. Срочные предупреждения сохраняют приоритет.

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

Тест test-portrait.cjs использует синтетические данные tests/fixtures/race-model.txt только в изолированном браузере. Пользовательская демонстрация доступна [на сайте](https://ap-radio.yoleotard.com/?lang=uk#remote-tour). Синтетическая борьба в приложение не подключена. Поле pos содержит собственные координаты. Показания race_start_pos не прошли сверку с текущим местом на HUD.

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

Локальный навык [code-polish](.agents/skills/code-polish/SKILL.md) помогает проверять изменения и сравнивать парные замеры через [compare.py](.agents/skills/code-polish/scripts/compare.py). Границы применения описаны в [AGENTS.md](AGENTS.md#контроль-качества-с-code-polish).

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
## Телеметрия 3.15 · экспериментальный контракт

`telemetry_contract.py` нормализует необязательный ext v1 после приёмников. Включение GT7_EXT=1, по умолчанию выключено. Старые записи и CSV остаются прежними. capabilities приходит при подключении и смене состояния. Возраст в мс задаёт общее поле age. Источник канала не меняется при source=replay. Схема и путь проверки описаны в tests/parity/README.md.

## 3.18.0 · Динамика

vehicle_dynamics.py даёт оценку в системе направления движения, справа положительная поперечная компонента. При скольжении эта ось может отличаться от оси кузова. При разрыве расчёт сбрасывается. Данные покрытия без проверенного источника C остаются пустыми. Автоматического штрафа или расчёта вертикальной силы нет. Включение через GT7_EXT=1. Тесты test_dynamics318.py и test-dynamics318.cjs проверяют синтетические ускорения, фильтр касания и переключение карточек на трёх языках. На реальной PS5 это не проверено.

## 3.20.0 · Вход, середина и выход

При GT7_EXT=1 новые отчёты corners.py делят зону по станции входа и минимуму скорости эталона. При совпадении границ деление отсутствует. Это не геометрический апекс. lap_dashboard.py сверяет сумму перед выводом и оценивает время следующего круга по медиане трёх последних совместимых результатов. Ошибка рассчитана по предыдущим прогнозам при наличии шести кругов. На примере 100 → 280 → 200 → 510 мс получено +180, −80, +310 мс, итого +410 мс. Проверено 43 тестами и регрессией Chromium/WebKit. Голос и исторические сравнения не переписаны.

## Кандидат 3.23.0 и измерения

- `format_selector.py` и `shift_analysis.py` отвечают за выбор подтверждённого формата и измерения переключений. Каналы A описаны в TELEMETRY.md.
- `docs/319.md`, `docs/321.md`, `docs/322.md` и `docs/323.md` описывают границы оценки сцепления, расчёта стратегии, голосовых запросов и локального разбора.
- `scripts/bench_server.py` запускает синтетический сервер на loopback с двумя клиентами и временной БД. `scripts/bench_windows.py` требует psutil в тестовом окружении и ограничивает только дочернюю группу. `scripts/bench_android.py` запускает изолированный тест Java на Redmi с синтетическими пакетами. Он не измеряет весь APK. GitHub Actions load.yml и limits.yml запускаются вручную.
