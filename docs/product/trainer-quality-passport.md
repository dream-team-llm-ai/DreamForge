# Паспорт качества ИИ-тренера DreamForge

> [!NOTE]
> **Назначение документа:** Воспроизводимый паспорт качества ИИ-тренера по 3 кейсам (`P1_weak_ikr`, `P2_single_interview`, `P3_smarter_gap`) для фиксации точности цитирования, полей черновиков и отказа от голословных выводов без ПДн и секретов.

## Подпись прогона

| Параметр | Значение |
| --- | --- |
| `build_sha` | `f2f8daf-dirty` |
| `date_utc` | `2026-12-15T18:51:06Z` |
| `provider` | `gigachat` |
| `model_id` | `GigaChat-2-Pro` |
| `prompt_version` | `v2.1` |
| `repeats` | `3` |
| `cases` | `P1_weak_ikr, P2_single_interview, P3_smarter_gap` |
| `overall_status` | **PASS** |

## Сводка по кейсам (`K/N`)

| Кейс | Описание | Итог | Совпадение цитаты (`slice`) | Поле черновика | Отказ от вывода без доказательств | `repair_triggered` | Средняя длительность, ms |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `P1_weak_ikr` | Слабая формулировка ИКР без материалов | 3/3 | — | 3/3 | 3/3 | 0/3 | 6932.4 |
| `P2_single_interview` | Анализ ровно одного проведённого интервью R01 | 3/3 | 3/3 | 3/3 | 3/3 | 0/3 | 6179.3 |
| `P3_smarter_gap` | Разрыв SMARTER (Ступени 1–2 без метрик) | 3/3 | — | 3/3 | 3/3 | 0/3 | 4172.9 |

## Детальные прогоны по повторам

| Повтор | Кейс | Модель | Итог | Совпадение цитаты | Поле черновика | Отказ от вывода без доказательств | `repair_triggered` | Длительность, ms | Ручная оценка полезности (0–2) | Комментарий автопроверки |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `P1_weak_ikr` | `GigaChat-2-Pro:2.0.30.01` | **PASS** | — | PASS | PASS | нет | 14760.0 |  | ok |
| 1 | `P2_single_interview` | `GigaChat-2-Pro:2.0.30.01` | **PASS** | PASS | PASS | PASS | нет | 6108.6 |  | ok |
| 1 | `P3_smarter_gap` | `GigaChat-2-Pro:2.0.30.01` | **PASS** | — | PASS | PASS | нет | 6795.0 |  | ok |
| 2 | `P1_weak_ikr` | `GigaChat-2-Pro:2.0.30.01` | **PASS** | — | PASS | PASS | нет | 3580.0 |  | ok |
| 2 | `P2_single_interview` | `GigaChat-2-Pro:2.0.30.01` | **PASS** | PASS | PASS | PASS | нет | 5690.3 |  | ok |
| 2 | `P3_smarter_gap` | `GigaChat-2-Pro:2.0.30.01` | **PASS** | — | PASS | PASS | нет | 2887.9 |  | ok |
| 3 | `P1_weak_ikr` | `GigaChat-2-Pro:2.0.30.01` | **PASS** | — | PASS | PASS | нет | 2457.3 |  | ok |
| 3 | `P2_single_interview` | `GigaChat-2-Pro:2.0.30.01` | **PASS** | PASS | PASS | PASS | нет | 6738.9 |  | ok |
| 3 | `P3_smarter_gap` | `GigaChat-2-Pro:2.0.30.01` | **PASS** | — | PASS | PASS | нет | 2835.9 |  | ok |
