# 3.14.2 · Доставка кадров и проверка выпуска

**Статус — частичная проверка, выпуск заблокирован.** База первого изменения `907ecda`, итог последней правки этапа `fcdfc7b`. Срезы разработки в общей ветке, без отдельных релизных тегов. Состав этапа по коммитам — ed8b891 1480dfe 3282c84 012dd73 1d8351f fcdfc7b.

Задержанные пачки терялись при отсечении по возрасту. Разделены запись и срочные команды, добавлены метки приёма. Для WebKit готовность изображений проверяется после смены источника. [Диагностика](check-3142.md).

Контроль на Windows в объединённом дереве 4849c6e — `python -B -m unittest discover -s android/tests`. Код 0, успешно 4, ошибок 0. На Redmi проверены обновление и запуск. Для базовой сборки CI были ошибки WebKit. На fcdfc7b прошли десять повторов. Физический разрыв Wi-Fi не воспроизводился.

[Общая матрица P01–P17, условия включения и откат](REPORT-3x.md) · [Замеры объединённой версии](LOAD-3x.md). Замеры не являются отдельным часовым тестом этого этапа.

## Затронутые файлы

- `.github/workflows/tests.yml`
- `CHANGELOG.md`
- `VERSION`
- `android/app/build.gradle`
- `android/app/src/main/java/com/apexradio/gt7/Coach.java`
- `android/app/src/main/java/com/apexradio/gt7/MobileHost.java`
- `android/app/src/main/java/com/apexradio/gt7/RaceService.java`
- `android/app/src/main/java/com/apexradio/gt7/Telemetry.java`
- `android/app/src/main/python/mobile_engine.py`
- `android/tests/CoachTest.java`
- `android/tests/test_mobile_engine.py`
- `docs/check-3142.md`
- `licensing/test-tour.cjs`
- `web/index.html`
