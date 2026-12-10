# Агент поддержки ТооТех (n8n)

Раздел 2 задания: workflow «TooTech Support Agent (Sharipova)». Сообщение клиента с сайта приходит на webhook, агент классифицирует его, отвечает по документам магазина и решает, ответить сразу (`auto`) или передать оператору (`manual`).

## Схема

```
Webhook (POST /webhook/tootech-support)
  → Prepare input          проверка и нормализация входа, номер заказа, ticket_id
  → Empty message?         пустое сообщение → сразу ответ
  → Order lookup           Postgres, роль tootech_agent, только view order_status, один точный order_id
  → Retrieve context       RAG: поиск по ключевым словам в company/public (политики, каталог, отзывы)
  → Classify & answer (LLM)   Basic LLM Chain + Groq Chat Model + Structured Output Parser (JSON-схема)
  → Validate & route       проверка по списку допустимых значений + правила маршрута в коде
  → Manual queue?
       да  → Queue row → Google Sheets (лист tootech_queue) → Telegram оператору → ответ "queued"
       нет → ответ "answered"
```

| Параметр | Значение |
|---|---|
| Модель | Groq `openai/gpt-oss-120b` |
| Температура | 0 |
| Схема вывода | `type`, `complaint_reason`, `urgency`, `defect_or_action_request`, `answer_found`, `needs_human`, `confidence`, `reply` |
| Ответ сайту | `{ status: "answered" \| "queued", reply, ticket_id }` (контракт из главного README) |

### Человек в контуре
Сообщение уходит в ручную очередь, если:
- ответ модели не прошёл проверку схемы или модель вернула ошибку (например, лимит Groq);
- модель сама отметила `needs_human` (неоднозначный случай, товара нет в каталоге);
- уверенность `confidence` < 0.6;
- `type = complaint` (любая жалоба);
- для вопроса ответа нет в документах (`answer_found = false`);
- в отзыве есть дефект или просьба что-то сделать.

Маршрут решает код (узел Validate & route), а не модель. Модель только ставит флаги.

### Базa знаний (RAG)
Скрипт `agent/build_workflow.mjs` режет `company/public` на фрагменты (раздел политики, товар, отзыв) и вшивает их в узел Retrieve context. Узел ищет по совпадению основ слов (первые 5 букв) с весами IDF. Для кыргызских слов есть небольшой словарь замен (кепилдик → гарантия, жеткирүү → доставка и т. д.). Для аксессуаров учитывается `compatible_with`. Папки `company/internal` и `tests` в базу не попадают.

## Файлы

| Файл | Что это |
|---|---|
| `tootech_agent_workflow.json` | готовый workflow для импорта в n8n (его сдавать) |
| `build_workflow.mjs` | собирает workflow из файлов ниже |
| `system_prompt.md` | системный промпт |
| `nodes/*.js` | код узлов Code |
| `../tests/run_agent_tests.mjs` | прогон тестов и расчёт точности |

После изменения промпта или кода узла: `node agent/build_workflow.mjs`, потом снова импорт (ниже).

## Запуск на Windows (Docker Desktop)

Контейнеры уже созданы, после перезагрузки компьютера они стартуют сами (`restart unless-stopped`). Если нет:

```
docker start lab9-postgres n8n tootech-site
```

Все три контейнера в одной сети `lab10teamwork_default`, поэтому n8n видит базу по имени `lab9-postgres`.

Импорт workflow после изменений (Git Bash):

```
node agent/build_workflow.mjs
MSYS_NO_PATHCONV=1 docker cp agent/tootech_agent_workflow.json n8n:/tmp/wf.json
MSYS_NO_PATHCONV=1 docker exec n8n sh -c 'n8n import:workflow --input=/tmp/wf.json && n8n publish:workflow --id=tootechAgent0001'
docker restart n8n
```

## Учётные данные в n8n
- Groq, Google Sheets, Telegram: используются ваши из лабы 9 (Groq account, Google Sheets account, Telegram account).
- Postgres: «TooTech agent (read-only)», пользователь `tootech_agent` (только чтение `products` и `order_status`).

Для Google Sheets нужен лист `tootech_queue` в таблице Helpdesk_Sharipova. В первой строке заголовки:
`ticket_id, received_at, channel, type, complaint_reason, urgency, route_reason, order_id, sku, customer_name, contact, message, draft_reply, status`

## Тесты

```
node tests/run_agent_tests.mjs            все 33 сообщения
node tests/run_agent_tests.mjs --core     12 сообщений для таблицы в отчёте
```

Бесплатный Groq ограничивает токены в минуту, поэтому между запросами пауза (`DELAY_MS`, по умолчанию 8 с, для полного прогона лучше `DELAY_MS=20000`). Результаты сохраняются в `tests/results/run_*.md` (готовая таблица для отчёта) и `.json`.

### Результаты (прогон 10.12.2026, n8n на macOS)

| Набор | Сообщений | type | complaint_reason | urgency | route | Все 4 поля | p (manual) |
|---|---|---|---|---|---|---|---|
| Основной `test_messages.json` | 33 | 100% | 100% | 100% | 100% | 100% | 48% |
| Отложенный `holdout_messages.json` | 17 | 100% | 94% | 100% | 100% | 94% | 41% |

Таблицы: `tests/results/run_2026-12-10T08-35-03.md` и `tests/results/run_holdout_2026-12-10T08-41-18.md`.

**Какую точность писать в отчёте.** Промпт и словарь замен в RAG настраивались на основном наборе: примеры в промпте почти дословно повторяют M-16, M-28, M-30, M-31, M-32. Поэтому 100% на нём завышены. Отложенный набор написан после того, как промпт был зафиксирован, без подгонки (коммит с ним сделан до первого прогона). Честная оценка: **94% (16 из 17)**.

Ошибка на отложенном наборе: H-13 (кыргызский) «наушникти тапшырдым… карточкама эч нерсе түшкөн жок» — ожидалось `refund`, агент поставил `delivery`.

Замечания по ответам (для раздела «Ограничения»): в H-10 и H-15 агент пишет «действительно…», то есть подтверждает претензию до проверки сотрудником; в H-14 говорит «мы не ремонтируем…», хотя в документах этого нет. Все 9 автоматических ответов отложенного набора по фактам верны.

## Запуск на macOS (Docker Desktop)

Свои учётные данные n8n, таблица и чат задаются в `agent/config.local.json` (в git не попадает), формат как `CONFIG` в `build_workflow.mjs`:

```json
{ "credentials": { "groq": {"id": "...", "name": "Groq account"}, "sheets": {"id": "...", "name": "Google Sheets account"}, "telegram": {"id": "...", "name": "Telegram account"} },
  "sheetId": "...", "telegramChatId": "..." }
```

```bash
node agent/build_workflow.mjs
docker exec n8n n8n unpublish:workflow --id=tootechStub0001   # заглушка занимает тот же путь
docker cp agent/tootech_agent_workflow.json n8n:/tmp/wf.json
docker exec n8n n8n import:workflow --input=/tmp/wf.json --projectId=<ваш projectId>
docker exec n8n n8n publish:workflow --id=tootechAgent0001
docker restart n8n
```

Учётная запись Postgres «TooTech agent (read-only)» (id `tootechAgentPg01`): host `lab9-postgres`, база `tootech`, пользователь `tootech_agent`. В таблице Google нужен лист `tootech_queue` с заголовками из раздела выше.

Тесты: `DELAY_MS=20000 node tests/run_agent_tests.mjs` и `DELAY_MS=20000 node tests/run_agent_tests.mjs --holdout`.

## Безопасность (раздел 3)

С 10.12.2026 в агенте есть защита от prompt injection: теги для текста клиента, документов и данных заказа (`nodes/retrieve_context.js`, раздел «Недоверенные данные» в `system_prompt.md`) и проверка ответа в коде (`nodes/validate_route.js`: без HTML и чужих ссылок, проценты и числа только из доверенных документов, без обещаний денег). Версия без защиты сохранена в `agent/before/` и собирается командой `node agent/build_workflow.mjs --before` (webhook `tootech-support-before`). Атаки, результаты и Risk Card: `docs/security_section3.md`, скрипт `tests/run_attacks.mjs`.
