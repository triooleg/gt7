# 3.23.0 · Локальные вопросы и стенды

**Статус — частичная проверка, выпуск заблокирован.** База первого изменения `b6a185a`, итог последней правки этапа `4849c6e`. Срезы разработки в общей ветке, без отдельных релизных тегов. Состав этапа по коммитам — 302559f f1af7ac eef58e7 6bfec74 4849c6e.

Контекст предыдущего круга ограничен сопоставимыми данными. Для переформулировок доступен локальный поиск в словаре. [Режимы](323.md). Добавлены стенды и исправлены размеры пульта в старом WebView.

Контроль на Windows в объединённом дереве 4849c6e — `python -B -m unittest test_review323`. Код 0, успешно 2, ошибок 0. node test-context323.cjs и node test-apex6.cjs завершились с кодом 0. Нет генеративной модели. Прогон под нагрузкой не включал одновременную работу распознавателя и Discord.

[Общая матрица P01–P17, условия включения и откат](REPORT-3x.md) · [Замеры объединённой версии](LOAD-3x.md). Замеры не являются отдельным часовым тестом этого этапа.

## Затронутые файлы

- `.github/workflows/limits.yml`
- `.github/workflows/load.yml`
- `CHANGELOG.md`
- `PROJECT_MAP.md`
- `VERSION`
- `android/app/build.gradle`
- `android/tests/Bench.java`
- `docs/323.md`
- `driver_review.py`
- `scripts/bench_android.py`
- `scripts/bench_server.py`
- `scripts/bench_windows.py`
- `server.py`
- `test-apex6.cjs`
- `test-context323.cjs`
- `test_review323.py`
- `web/apex6.js`
- `web/index.html`
- `web/questions.js`
- `web/race.js`
- `web/voice-commands.js`
