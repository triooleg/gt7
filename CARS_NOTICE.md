# Homecat 80 · Справочник автомобилей GT7

Локальный файл `cars.json` связывает 597 игровых идентификаторов с маркой и названием модели. Год оставлен в игровом формате, если он есть в названии. Справочник не содержит изображений, исходного кода, характеристик, информации о владельцах или данных заездов.

- [zetetos/gt-telemetry, инвентарь](https://github.com/zetetos/gt-telemetry/tree/1d006b5427e267176a29d3114bd7835b0228cbeb/pkg/vehicles/inventory) — 590 записей с числовыми именами файлов, поля carId, manufacturer, model. Лицензия MIT приведена ниже.
- [ddm999/gt7info, таблицы cars.csv и maker.csv](https://github.com/ddm999/gt7info/tree/eb1853cac42c51339dfd10fb7d52cf089ce3a2d6/_data/db) — сверка названий и семь дополнительных ID (3515 и 3593–3598). [MIT-0](https://github.com/ddm999/gt7info/blob/eb1853cac42c51339dfd10fb7d52cf089ce3a2d6/LICENSE), Daniel Lee / @ddm999.

При расхождениях использован первый источник. Повторы марки в названии устранены. Для ID 3258 год не указан. Для ID 3659 в обоих источниках указан 2023 год.

## Лицензия zetetos/gt-telemetry

MIT License

Copyright (c) 2024 vwhitteron

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
