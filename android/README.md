# Apex Radio для Android · 2.10.0 beta

[Завантажити APK](https://github.com/triooleg/gt7/releases/download/v2.10.0/ApexRadio.apk) · [English](#english)

Телефон сам приймає телеметрію GT7 з PS5, зберігає еталони, розраховує підказки й відтворює їх через свій аудіовихід. Потрібен Android 8 або новіший. Тестування на емуляторі виконано на Android 11.

1. Завантаж APK із цього випуску на телефон, відкрий файл і підтвердь встановлення. Якщо Android запитає дозвіл установлювати програми з цього джерела, після встановлення його можна вимкнути.
2. Зупини інші приймачі Apex Radio для цієї PS5. З’єднай телефон і консоль з однією домашньою мережею. Гостьова мережа з ізоляцією пристроїв не підійде.
3. Увімкни PS5 і GT7. Запусти Apex Radio. Вибери мову голосу та залиш поле IP порожнім для автопошуку. Якщо пошук не спрацює, зупини сервер і введи локальну IPv4-адресу PS5 вручну.
4. Натисни **Запустити сервер**, дозволь сповіщення, перевір звук до початку руху. Короткі команди вже в APK. Для озвучування часу кіл установи офлайн-голос Android відповідною мовою.
5. Перетни лінію старту, проїдь повне коло без пауз і зупинок. На наступному колі тренер звірить траєкторію. Еталони розділені за автомобілем і формою траси. При розриві зв’язку або паузі поточне коло відкидається.
6. Якщо команди запізнюються в навушниках, перед наступним заїздом збільш випередження на 50–100 мс. Типове значення 550 мс. Після заїзду зупини службу в застосунку або зі сповіщення, щоб не витрачати заряд.

На деяких телефонах енергозбереження може призупиняти мережу. Якщо спостерігаєш обриви із заблокованим екраном, перевір налаштування фонової роботи Apex Radio.

Пробний період триває 30 діб від встановлення. Для активації введи окремий код ліцензії внизу екрана. Прив’язаний до Windows код не переноситься. Перед видаленням пам’ятай, що профіль та еталони зберігаються лише на телефоні.

### Межі бета-версії

Це автономний тренер з локальним звуком. Тут немає трансляції у Discord на PS5, віддаленого вебпульта, споттера, стратегії піт-стопів, запису MP3 та синхронізації з ПК. Для цих можливостей залишайся на Windows або Linux. Автоматичне призначення з адмінки діє лише для Windows. Реальне підключення Android до консолі ще потребує перевірки.

## English

[Download Android beta](https://github.com/triooleg/gt7/releases/download/v2.10.0/ApexRadio.apk). Install on Android 8+, stop the other receiver and use the same network as your PS5. Choose EN at the top for English controls and select the voice language separately. Leave IP blank for automatic discovery, or enter the local PS5 IPv4 address. Start the server, allow notifications, test sound before driving, cross the start line and complete a full uninterrupted lap. Increase cue lead if your headphones introduce latency. Stop from the app or notification after driving.

Local audio only. Pedal clips are included. Lap times require offline Android speech. The app uses a separate 30-day trial and manual license. This beta does not include Discord streaming, remote web controls, spotter, strategy, recording or desktop sync. Tested with simulated UDP and recorded data, pending physical phone and PS5 validation.

## Сборка и проверка

Сборка на Windows использует JDK 17, Android SDK Platform 35 и Build Tools 35.0.0. В runtime/android разместите распакованные каталоги jdk, platform и build соответственно. В корне runtime/android нужен bc.jar из org.bouncycastle:bcprov-jdk18on:1.80, SHA-256 проверяется при сборке. Для коротких реплик используйте Python проекта с Piper и MODEL, указывающей на локальные модели Лады, Дениса и Алекса. См. [подготовку окружения](../docs/Windows-QA.md) и [атрибуцию](NOTICE.txt).

~~~powershell
runtime/native/py/python.exe -B -X utf8 android/prompts.py
python android/build.py
~~~

APK сохраняется в runtime/android/out. При первой сборке создаётся локальный ключ в домашнем каталоге пользователя в .apex-radio-signing. Храните его отдельно от репозитория и сохраните защищённую резервную копию для будущих обновлений. Сторонняя сборка с другим ключом не обновит установленный официальный APK.

Для тестов с JDK 17 после сборки используйте свободный порт UDP 33740 на loopback.

~~~powershell
$cp = 'runtime/android/out/classes;runtime/android/bc.jar;runtime/android/fixture'
javac --release 8 -encoding UTF-8 -cp $cp -d runtime/android/fixture android/tests/TelemetryTest.java android/tests/CoachTest.java
java -cp $cp com.apexradio.gt7.TelemetryTest
java -cp $cp com.apexradio.gt7.CoachTest
~~~
