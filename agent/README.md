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

## Для специалиста по безопасности
Защит от prompt injection в этой версии нет: текст клиента и документы RAG вставляются в промпт без тегов. Это состояние «до» для атак A-01…A-05. Что уже есть само по себе (из требований раздела 2): маршрут и допустимые значения проверяет код, база закрыта ролью только для чтения, сайт показывает ответ как текст. Теги для недоверенного ввода добавляются в `nodes/retrieve_context.js` (переменная `prompt`) и в `system_prompt.md`.
