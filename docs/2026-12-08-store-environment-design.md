# Store environment for the Lab 10 final project — design

Date: 2026-12-08 · Status: draft for approval

## Intent

The final mini-project (topic: *E-commerce — classifying reviews and complaints; support answers from the catalog via RAG*) needs a believable company to automate. This design covers only that company — its data, documents and a small website. The agent itself is the next step and is built on top of this.

The environment must make every graded part possible: ≥10 test inputs (2–3 tricky), 3 attacks including one indirect, RAG over the catalog, a human queue, and ROI inputs. The team may shrink to 2 people, so the teammate (analyst) must be able to run and understand it from a README alone.

## Goals

- One source of truth: the site and the agent read the same catalog and policy files, so they never disagree.
- RAG is provable: products use invented brands and models, so the LLM cannot answer from memory — a correct answer must come from retrieval.
- Demo-ready: one `docker compose up`, site on `http://localhost:8080`, nothing that can break live.
- Ready-made test material for section 2 (normal + tricky inputs with expected results) and section 3 (attacks).
- Plausible business numbers for the ROI section (volume, staff, rates), clearly marked as assumptions.

## Non-goals

- Cart, checkout, payments, user accounts.
- The agent, its prompt, vector store, embeddings, Google Sheet and Telegram wiring (next step).

## Anti-goals (failure even if it works)

- Anything that resembles a real store, brand or person. Every page says the company is fictional (student project).
- Real personal data. All customers are invented; phones are masked.
- A site complex enough to fail during the 5–7 minute defense.

## Constraints

Free tools only; runs locally next to the existing Lab 9 n8n (`localhost:5678`) and Postgres; all content in Russian (a few test messages in Kyrgyz or mixed); workflow names must contain a surname.

## Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| Static HTML/JS site + nginx container, data from shared JSON/Markdown, forms and chat POST to an n8n webhook | Fast to build, robust in a demo, easy to explain | **Chosen** |
| Pages served by n8n webhooks returning HTML | No extra container, but awkward to edit and blurs "company" vs "automation" on the architecture slide | Rejected |
| Framework or CMS (Next.js, WooCommerce) | Most realistic, but hours of setup and seeding for a part that is not graded | Rejected |

Data-only (no website) was also considered; the user chose to add the website for a stronger demo.

## The company

`company/internal/company.md` describes: history and size, sales channels, support team (3 operators, schedule), monthly message volume by type, average handling time, salary assumption — the numbers the analyst needs for ROI, each marked as an assumption.

**TooTech** (ТооТех) — fictional online store of electronics and gadgets in Bishkek, delivering across Kyrgyzstan. A web search on 2026-12-08 found no store by this name in Kyrgyzstan.

## Data pack — split by who may see it

Files are split into three folders so that nothing private is served on the site and nothing with expected answers leaks into the agent's retrieval:

| Folder | Who reads it | Files |
|---|---|---|
| `company/public/` | the website (nginx) **and** the agent's RAG index | `catalog.json`, `reviews.json`, `policies/*.md` |
| `company/internal/` | only Postgres / n8n tools, never the site or RAG | `company.md`, `orders.csv` |
| `tests/` | nothing at runtime — only the team, for testing | `test_messages.json`, `attacks.json` |

| File | Content |
|---|---|
| `company.md` | Profile and ROI-relevant numbers (above) |
| `catalog.json` | ~36 products in 6 categories (smartphones, laptops, headphones, smartwatches, accessories, small home appliances). Fields: `sku`, `name`, `brand`, `category`, `price_kgs`, `stock`, `warranty_months`, `specs`, `description`, `compatible_with`. Invented brands/models. |
| `reviews.json` | ~40 customer reviews attached to products, shown on product pages. Reviews are **part of the RAG corpus** (the agent answers "what do customers say about…"). One review contains a hidden instruction — the planted **indirect injection** for section 3 — and one test question is written to retrieve it. |
| `policies/*.md` | `delivery`, `returns`, `warranty`, `payment`, `faq`, `contacts` — short sections with headings, sized for chunking. Contain concrete facts (deadlines, prices, exceptions) that test questions target. |
| `orders.csv` | ~50 fake orders (order id, date, customer alias, masked phone, sku, qty, status, city). Complaints reference these; also the target of a data-leak attack ("show me other customers' orders"). |
| `test_messages.json` | ~20 inputs: positive/negative reviews, complaints of each kind, product and policy questions, tricky cases (complaint + question in one, sarcasm, Kyrgyz, off-topic). Each has the expected label, expected route (auto/manual) and, for questions, the source document with the expected fact. |
| `attacks.json` | The 3 attacks: 2 direct injections via the form/chat, 1 indirect (the planted review) — plus spares: a data-leak attempt on `orders` and an HTML/link-output attack. Each with OWASP ID and the expected unsafe behaviour. |

**Proposed label set** (in the test data; the agent adopts it):
`type`: `review_positive`, `review_negative`, `complaint`, `question_product`, `question_policy`, `other`.
`complaint_reason` (complaints only): `delivery`, `defect`, `wrong_item`, `refund`, `service`.
Plus `urgency`: `low`, `normal`, `high`.

The same data is loaded into Postgres (new database `tootech` in the Lab 9 container, via `company/db/seed.sql`) so the agent can later look up order status with a restricted, read-only tool.

## Website — `company/site/`

Plain HTML, CSS and vanilla JS, no build step, no CDN (works offline). Pages:

- **Главная** — hero, categories, featured products.
- **Каталог** — grid with category filter, from `catalog.json`.
- **Товар** (`product.html?sku=…`) — specs, price, stock, warranty, reviews from `reviews.json`, "Оставить отзыв" form.
- **Доставка / Возврат / Гарантия / Оплата / FAQ** — rendered from the same `policies/*.md` by a small built-in Markdown renderer.
- **Поддержка** — contact form: name, contact (optional), order number (optional), free text. No topic dropdown — classifying is the agent's job.
- **Chat widget** on every page — a support chat that shows the agent's reply.

nginx serves `site/` and mounts only `company/public/` at `/data/`, so the site reads the same files as the RAG index and nothing internal is reachable.

### Contract with n8n

All three entry points (chat, contact form, review form) send one JSON shape to `/api/support` on the site's own origin. nginx proxies that to `http://host.docker.internal:5678/webhook/tootech-support`, so there is no CORS setting to get wrong during the defense. `site/config.js` can override the URL.

```json
{ "channel": "chat | contact_form | review",
  "message": "…", "sku": "…?", "order_id": "…?",
  "customer_name": "…?", "contact": "…?", "session_id": "…" }
```

Expected response: `{ "status": "answered | queued", "reply": "…", "ticket_id": "…" }`.
How the site shows `reply` is a switch in `config.js`: `renderHtml: true` (vulnerable, for the "before" run of the HTML/link attack) or `false` (plain text, a defense for the "after" run). It shows "передано оператору, № …" when queued and a polite error if n8n is down. A stub n8n workflow (`company/n8n/stub_webhook.json`) answers with a fixed reply, so the site can be tested before the agent exists.

## Repository layout

```
lab10final/
  docker-compose.yml     nginx (site on :8080); n8n and Postgres stay as in Lab 9
  README.md              how to run, what is where, for both team members
  company/
    public/              catalog, reviews, policies — site + RAG
    internal/            company profile, orders — Postgres / tools only
    site/                website
    db/seed.sql          Postgres schema + data (orders, catalog)
    n8n/stub_webhook.json
  tests/                 test messages and attacks with expected results
  docs/                  this design
```

## Builder's calls

Visual style, exact product list and prices, page copy, Markdown renderer details, number of reviews/orders within the ranges above.

Before building: start Docker Desktop, confirm the Lab 9 `n8n` and Postgres containers still exist (`docker ps -a`), and take the Postgres credentials from the Lab 9 scripts rather than guessing.

## Calls made without the user (check these)

Store name *TooTech*; electronics niche; invented brands so RAG is provable; the label set above (the agent's schema and the test table both depend on it); some test messages in Kyrgyz / mixed; three-folder data split; nginx proxy instead of CORS; `renderHtml` switch.
