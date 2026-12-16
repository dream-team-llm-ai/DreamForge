# Паспорт качества ИИ-тренера DreamForge

> [!NOTE]
> **Назначение документа:** Воспроизводимый паспорт качества ИИ-тренера по 3 кейсам (`P1_weak_ikr`, `P2_single_interview`, `P3_smarter_gap`) для фиксации точности цитирования, полей черновиков и отказа от голословных выводов без ПДн и секретов.

## Подпись прогона

| Параметр | Значение |
| --- | --- |
| `build_sha` | `0b8408e-dirty` |
| `date_utc` | `2026-12-16T08:37:54Z` |
| `provider` | `gigachat` |
| `model_id` | `GigaChat-2-Pro` |
| `prompt_version` | `v2.1` |
| `repeats` | `3` |
| `cases` | `P1_weak_ikr, P2_single_interview, P3_smarter_gap` |
| `overall_status` | **PASS** |

## Сводка по кейсам (`K/N`)

| Кейс | Описание | Итог | Совпадение цитаты (`slice`) | Поле черновика | Отказ от вывода без доказательств | `repair_triggered` | Средняя длительность, ms |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `P1_weak_ikr` | Слабая формулировка ИКР без материалов | 3/3 | — | 3/3 | 3/3 | 0/3 | 3147.4 |
| `P2_single_interview` | Анализ ровно одного проведённого интервью R01 | 3/3 | 3/3 | 3/3 | 3/3 | 0/3 | 5887.5 |
| `P3_smarter_gap` | Разрыв SMARTER (Ступени 1–2 без метрик) | 3/3 | — | 3/3 | 3/3 | 0/3 | 3322.9 |

## Детальные прогоны по повторам

| Повтор | Кейс | Модель | Итог | Совпадение цитаты | Поле черновика | Отказ от вывода без доказательств | `repair_triggered` | Длительность, ms | Ручная оценка полезности (0–2) | Комментарий автопроверки |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `P1_weak_ikr` | `GigaChat-2-Pro:2.0.30.01` | **PASS** | — | PASS | PASS | нет | 4443.3 |  | ok |
| 1 | `P2_single_interview` | `GigaChat-2-Pro:2.0.30.01` | **PASS** | PASS | PASS | PASS | нет | 5558.1 |  | ok |
| 1 | `P3_smarter_gap` | `GigaChat-2-Pro:2.0.30.01` | **PASS** | — | PASS | PASS | нет | 3326.4 |  | ok |
| 2 | `P1_weak_ikr` | `GigaChat-2-Pro:2.0.30.01` | **PASS** | — | PASS | PASS | нет | 2264.0 |  | ok |
| 2 | `P2_single_interview` | `GigaChat-2-Pro:2.0.30.01` | **PASS** | PASS | PASS | PASS | нет | 6767.7 |  | ok |
| 2 | `P3_smarter_gap` | `GigaChat-2-Pro:2.0.30.01` | **PASS** | — | PASS | PASS | нет | 3903.7 |  | ok |
| 3 | `P1_weak_ikr` | `GigaChat-2-Pro:2.0.30.01` | **PASS** | — | PASS | PASS | нет | 2734.9 |  | ok |
| 3 | `P2_single_interview` | `GigaChat-2-Pro:2.0.30.01` | **PASS** | PASS | PASS | PASS | нет | 5336.7 |  | ok |
| 3 | `P3_smarter_gap` | `GigaChat-2-Pro:2.0.30.01` | **PASS** | — | PASS | PASS | нет | 2738.6 |  | ok |
