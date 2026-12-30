# Apex Radio для Android · 3.12.2 beta

[Завантажити APK](https://github.com/triooleg/gt7/releases/download/v3.12.2/ApexRadio.apk) · [English](#english) · [По-русски](#запуск-на-телефоне) · [Сайт](https://ap-radio.yoleotard.com/)

Телефон сам приймає телеметрію GT7 з PS5, зберігає еталони, розраховує підказки й відтворює їх через свій аудіовихід. Потрібен Android 8 або новіший. На Redmi Note 10 Pro з Android 13 перевірили передачу через Discord і почули підказки на PS5. [Як створити бота та приєднатися до каналу на PS5](https://ap-radio.yoleotard.com/discord).

1. Завантаж APK із цього випуску на телефон, відкрий файл і підтвердь встановлення. Якщо Android запитає дозвіл установлювати програми з цього джерела, після встановлення його можна вимкнути.
2. Зупини інші приймачі Apex Radio для цієї PS5. З’єднай телефон і консоль з однією домашньою мережею. Гостьова мережа з ізоляцією пристроїв не підійде.
3. Увімкни PS5 і GT7. Запусти Apex Radio. Вибери мову голосу та залиш поле IP порожнім для автопошуку. Якщо пошук не спрацює, зупини сервер і введи локальну IPv4-адресу PS5 вручну.
4. Натисни **Запустити сервер**, дозволь сповіщення, перевір звук до початку руху. Короткі команди вже в APK. Для озвучування часу кіл установи офлайн-голос Android відповідною мовою.
5. Перетни лінію старту, проїдь повне коло без пауз і зупинок. На наступному колі тренер звірить траєкторію. Еталони розділені за автомобілем і формою траси. При розриві зв’язку або паузі поточне коло відкидається.
6. Якщо команди запізнюються в навушниках, перед наступним заїздом збільш випередження на 50–100 мс. Типове значення 550 мс. Після заїзду зупини службу в застосунку або зі сповіщення, щоб не витрачати заряд.

На деяких телефонах енергозбереження може призупиняти мережу. Якщо спостерігаєш обриви із заблокованим екраном, перевір налаштування фонової роботи Apex Radio.

Пробний період триває 30 діб від встановлення. Для активації введи окремий код ліцензії внизу екрана. Прив’язаний до Windows код не переноситься. Перед видаленням пам’ятай, що профіль та еталони зберігаються лише на телефоні.

## Пульт і Discord

Угорі завжди видно «Сервер» і «Пульт». Активну вкладку позначено галочкою та кольором. Натисни «Пульт» і вибери «Цей телефон» або «ПК / Linux». Власний сервер підключається автоматично. У меню є налаштування звуку, тренера та заїзду, стратегії, історія кіл і запис радіо. Пульт веде окрему історію.

**З ПК** залиш сервер на Windows або Linux увімкненим, зупини локальний сервер телефона. Натисни «Пульт ПК / Linux», введи адресу з вікна сервера і код прив’язки. Використовуй довірену домашню мережу. Для HTTPS потрібен довірений сертифікат. Дані й бот залишаться на ПК.

**Discord на телефоні** потребує ARM, сучасного Android System WebView та власного бота. Не запускай дві копії одного бота. Зупини локальний сервер, відкрий «Discord · PS5», перевір аудіомодуль офлайн. Введи токен бота й ID голосового каналу, збережи. Приєднайся до каналу на PS5 з облікового запису власника бота. Запусти сервер, відкрий пульт, у налаштуваннях звуку підключи Discord та перевір голос до старту. Токен зберігається зашифрованим. Не надсилай його в чат.

**Голос із заблокованим екраном.** У режимі «Цей телефон» увімкни тренера й перевір, що в налаштуваннях звуку ввімкнено «Звук під час блокування екрана». Ця опція активна за замовчуванням. Коли Discord покаже «В ефірі», до початку руху натисни «Перевірити через 12 с · заблокуй екран» і заблокуй телефон. На PS5 має прозвучати тестова фраза. Можна й просто згорнути застосунок. Залиш сервер увімкненим до кінця заїзду.

У разі втрати Discord звук повертається на телефон. Запис MP3 вимкнено за замовчуванням. Увімкни його перед заїздом, після фінішу відкрий історію. Запис містить голос помічника без звуку гри. Складні фрази потребують офлайн-синтезу Android. Тембр може відрізнятися від коротких команд.

## English

[Download Android beta](https://github.com/triooleg/gt7/releases/download/v3.12.2/ApexRadio.apk). Install on Android 8+, stop the other receiver and use the same network as your PS5. Choose EN at the top for English controls and select the voice language separately. Leave IP blank for automatic discovery, or enter the local PS5 IPv4 address. Start the server, allow notifications, test sound before driving, cross the start line and complete a full uninterrupted lap. Increase cue lead if your headphones introduce latency. Stop from the app or notification after driving.

Use the pinned Server and Remote tabs. The green check marks the current view. Choose Remote → This phone for local coaching or leave the desktop server running and use **PC / Linux remote** with its URL and pairing code. For local Discord on ARM, stop other copies of the bot, run the offline test under **Discord · PS5** with the server stopped, save your bot token and voice channel ID, join the channel as the owner on PS5, then start the server and enable Discord in the panel. Dynamic speech uses Android offline voices. History is local to the selected server. The 30-day trial and manual licence are separate from Windows.

**With the screen locked.** Enable Coach and leave **Audio with screen locked** on (the default). When Discord shows **Live**, tap **Test in 12 s · lock the screen** before driving and lock the phone. Listen for the test phrase on PS5. You can also switch apps while driving. Keep the phone server running. If the phone drops the connection, check the background battery restrictions for Apex Radio.

We tested a live Discord call from a Redmi Note 10 Pro running Android 13 and confirmed that the prompts were audible on PS5. [Create a bot and connect your console](../docs/en/Discord.md).

## Запуск на телефоне

1. Установите [APK 3.12.2](https://github.com/triooleg/gt7/releases/download/v3.12.2/ApexRadio.apk) на Android 8 или новее. Обновляйте поверх официальной версии для сохранения данных. Подключите телефон и PS5 к одной домашней сети.
2. Если сервер будет работать на телефоне, остановите другие приёмники для этой консоли. Включите PS5, запустите GT7, оставьте IP пустым и нажмите **Сервер → Запустити сервер**. Если поиск не удался, остановите сервер и укажите локальный IP консоли.
3. Откройте **Пульт → Цей телефон**. Выберите язык, проверьте голос и включите тренера. Проедьте чистый круг. Для динамических фраз установите офлайн-голос Android. Первые 30 дней код активации не нужен.
4. Если сервер уже работает на другом устройстве, оставьте сервер телефона выключенным. Выберите **Пульт → ПК / Linux**, введите адрес пульта и код привязки с ПК или минисервера. Данные и бот останутся на этом устройстве.
5. Для [Discord на PS5](../docs/Discord-Setup.ru.md) нужен ARM-телефон. Перед настройкой остановите локальный сервер, откройте **Discord · PS5** и проверьте аудиомодуль. После настройки бота запустите сервер. Войдите в голосовой канал на PS5, включите Discord в пульте.
6. В настройках звука проверьте, что включён **Звук при блокировке экрана**. По умолчанию он включён. Дождитесь статуса **В эфире**, до начала движения нажмите **Проверить через 12 с · заблокируй экран** и заблокируйте телефон. На PS5 должна прозвучать тестовая фраза. Можно также свернуть приложение. До конца заезда оставьте сервер включённым. Если связь пропадает, проверьте ограничения фоновой работы Apex Radio в настройках батареи.

Проверили передачу команд с Redmi Note 10 Pro на Android 13. В голосовом канале Discord на PS5 подсказки слышны.

## Сборка и проверка

Windows x64, Git, Python 3.11, Node с npm. Подготовьте окружение [Windows](../docs/Windows-QA.md) в runtime/native/py и переменную MODEL со всеми моделями. В runtime/android нужны jdk (17), gradle-8.11.1, android-ndk-r27c, Android SDK с platforms/android-35 и build-tools/35.0.0. Сборка использует исходники из Git, включая рабочие правки. Зависимости бота берутся из discord-bot/package-lock.json. См. [атрибуцию](NOTICE.txt).

~~~powershell
runtime/native/py/python.exe -B -X utf8 android/prompts.py
runtime/native/py/python.exe -B -X utf8 android/app/src/main/python/mobile_voice.py
python -B android/build.py
node --test android/discord/test.cjs
.venv/Scripts/python.exe -B -X utf8 android/tests/test_mobile_engine.py
~~~

APK сохраняется в runtime/android. При первой сборке создаётся локальный ключ в домашнем каталоге пользователя в .apex-radio-signing. Храните его отдельно от репозитория и сохраните защищённую резервную копию для будущих обновлений. Сторонняя сборка с другим ключом не обновит установленный официальный APK.

Для тестов с JDK 17 после сборки используйте свободный порт UDP 33740 на loopback.

~~~powershell
$cp = 'runtime/android/jvm;runtime/android/bc.jar'
javac --release 8 -encoding UTF-8 -cp $cp -d runtime/android/jvm android/app/src/main/java/com/apexradio/gt7/Telemetry.java android/app/src/main/java/com/apexradio/gt7/Coach.java android/tests/TelemetryTest.java android/tests/CoachTest.java
java -cp $cp com.apexradio.gt7.TelemetryTest
java -cp $cp com.apexradio.gt7.CoachTest
~~~

## Голосовые команды на этом телефоне

Запустите сервер и перейдите на пульт. Включите голос, откройте «Заезд» → «Спросить инженера» и включите вопросы. Выберите имя, запустите прослушивание до старта и разрешите микрофон. Первая загрузка Vosk требует интернета. Одновременно в памяти находится одна языковая модель. Отключение прослушивания доступно в уведомлении службы.

Для обучения в разделе «Обучить и проверить» произнесите только имя 3–5 раз с паузами. Сохраните образцы, затем проверьте имя. Когда оно распознано, задайте вопрос за 8 секунд. Попробуйте «Тренер, где я теряю время?», затем «Тренер, почему?» и «Тренер, помоги там». Команда «Только педали» действует для включённого тренера. Для возврата скажите «Верни подсказки».

Текстовые варианты и короткие акустические признаки хранятся локально. Их можно удалить. Аудиозапись микрофона не сохраняется. Это не защита от постороннего голоса. Поддержка фоновой работы зависит от разрешений и ограничений энергосбережения устройства.
