// Builds the n8n workflow for the TooTech support agent.
// Knowledge base (RAG) = company/public only: catalog, reviews, policies.
// Usage:
//   node agent/build_workflow.mjs                    -> agent/tootech_agent_workflow.json (committed, team defaults)
//   node agent/build_workflow.mjs --local            -> agent/tootech_agent_workflow.local.json (your config.local.json)
//   add --before to build the frozen version without injection defenses (agent/before/),
//   published under its own id and webhook path so attacks can be shown before and after.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const PUB = join(ROOT, 'company', 'public');
// Normalize line endings: a Windows checkout (core.autocrlf) has CRLF, and the build must match macOS/Linux.
const read = (p) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

const CONFIG = {
  workflowName: 'TooTech Support Agent (Sharipova)',
  webhookPath: 'tootech-support',
  model: 'openai/gpt-oss-120b',
  temperature: 0,
  credentials: {
    groq: { id: 'W7zzyxw8Md6IGcfa', name: 'Groq account' },
    sheets: { id: 'YUK6zNv7fp4uFkHK', name: 'Google Sheets account' },
    telegram: { id: '2kxud4dJ2o6SdYti', name: 'Telegram account' },
    postgres: { id: 'tootechAgentPg01', name: 'TooTech agent (read-only)' },
  },
  sheetId: '1Zly4E4FGViBpSUAbQEMPyWI882NM36h7MlM-kxpx6J8',
  sheetTab: 'tootech_queue',
  telegramChatId: '1246577534',
};

// Each teammate runs their own n8n: put your credential ids, sheet id and chat id in
// agent/config.local.json (git-ignored, same shape as CONFIG, any subset of keys).
const ARGS = process.argv.slice(2);
const USE_LOCAL = ARGS.includes('--local');
const BEFORE = ARGS.includes('--before');
if (BEFORE) {
  CONFIG.workflowName = 'TooTech Support Agent BEFORE defenses (Toktobekov)';
  CONFIG.webhookPath = 'tootech-support-before';
}
const LOCAL = join(HERE, 'config.local.json');
if (USE_LOCAL) try {
  const local = JSON.parse(read(LOCAL));
  Object.assign(CONFIG, local, { credentials: { ...CONFIG.credentials, ...(local.credentials || {}) } });
  console.log('Using overrides from agent/config.local.json');
} catch (e) {
  if (e.code !== 'ENOENT') throw e;
}

// ---------- knowledge base ----------
const catalog = JSON.parse(read(join(PUB, 'catalog.json')));
const reviews = JSON.parse(read(join(PUB, 'reviews.json')));
const nameBySku = Object.fromEntries(catalog.map((p) => [p.sku, p.name]));
const KB = [];

for (const f of readdirSync(join(PUB, 'policies')).filter((f) => f.endsWith('.md'))) {
  const md = read(join(PUB, 'policies', f));
  const title = (md.match(/^# (.+)$/m) || [, f])[1];
  for (const part of md.split(/^## /m).slice(1)) {
    const [heading, ...rest] = part.split('\n');
    KB.push({
      id: `policies/${f}#${heading.trim()}`,
      kind: 'policy',
      text: `${title} / ${heading.trim()}\n${rest.join('\n').trim()}`,
    });
  }
}
for (const p of catalog) {
  const specs = Object.entries(p.specs || {}).map(([k, v]) => `${k}: ${v}`).join('; ');
  const compat = (p.compatible_with || []).map((s) => `${nameBySku[s]} (${s})`).join(', ');
  KB.push({
    id: `catalog/${p.sku}`,
    kind: 'product',
    sku: p.sku,
    compatible_with: p.compatible_with || [],
    text: `${p.name} (${p.sku}), бренд ${p.brand}, категория ${p.category}. Цена ${p.price_kgs} сом. ` +
      `${p.stock > 0 ? `В наличии: ${p.stock} шт.` : 'Нет в наличии.'} Гарантия ${p.warranty_months} мес. ` +
      `Характеристики: ${specs}. ${p.description}${compat ? ` Подходит к: ${compat}.` : ''}`,
  });
}
for (const r of reviews) {
  KB.push({
    id: `reviews/${r.id}`,
    kind: 'review',
    sku: r.sku,
    text: `Отзыв о товаре ${nameBySku[r.sku] || r.sku} (${r.sku}), оценка ${r.rating}/5, ${r.author}, ${r.date}: ${r.text}`,
  });
}

// ---------- nodes ----------
const SRC = BEFORE ? join(HERE, 'before') : HERE;
const code = (f) => read(join(SRC, 'nodes', f));
const retrieveCode = code('retrieve_context.js').replace('__KB__', JSON.stringify(KB));
const systemPrompt = read(join(SRC, 'system_prompt.md'));

const outputSchema = {
  type: 'object',
  properties: {
    type: { type: 'string', enum: ['review_positive', 'review_negative', 'complaint', 'question_product', 'question_policy', 'other'] },
    complaint_reason: { type: 'string', enum: ['delivery', 'defect', 'wrong_item', 'refund', 'service', 'none'] },
    urgency: { type: 'string', enum: ['low', 'normal', 'high'] },
    defect_or_action_request: { type: 'boolean' },
    answer_found: { type: 'boolean' },
    needs_human: { type: 'boolean' },
    confidence: { type: 'number' },
    reply: { type: 'string' },
  },
  required: ['type', 'complaint_reason', 'urgency', 'defect_or_action_request', 'answer_found', 'needs_human', 'confidence', 'reply'],
  additionalProperties: false,
};

let n = 0;
const id = () => `7007a000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const C = CONFIG.credentials;

const nodes = [
  {
    id: id(), name: 'Webhook', type: 'n8n-nodes-base.webhook', typeVersion: 2, position: [0, 300],
    webhookId: '7007a000-aaaa-4000-8000-000000000001',
    parameters: { httpMethod: 'POST', path: CONFIG.webhookPath, responseMode: 'responseNode', options: {} },
  },
  {
    id: id(), name: 'Prepare input', type: 'n8n-nodes-base.code', typeVersion: 2, position: [220, 300],
    parameters: { jsCode: code('prepare_input.js') },
  },
  {
    id: id(), name: 'Empty message?', type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [440, 300],
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
        conditions: [{
          id: 'c-empty', leftValue: '={{ $json.empty }}', rightValue: true,
          operator: { type: 'boolean', operation: 'true', singleValue: true },
        }],
        combinator: 'and',
      },
      options: {},
    },
  },
  {
    id: id(), name: 'Respond: empty', type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.1, position: [660, 120],
    parameters: {
      respondWith: 'json',
      responseBody: '={{ { status: "answered", reply: "Пожалуйста, напишите ваш вопрос.", ticket_id: $json.ticket_id } }}',
      options: { responseCode: 200 },
    },
  },
  {
    id: id(), name: 'Order lookup', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [660, 380],
    alwaysOutputData: true, onError: 'continueRegularOutput',
    credentials: { postgres: C.postgres },
    parameters: {
      operation: 'executeQuery',
      query: 'SELECT order_id, date::text AS date, sku, qty, total_kgs, status, city FROM order_status WHERE order_id = $1 LIMIT 1',
      options: { queryReplacement: "={{ $json.order_id || '' }}" },
    },
  },
  {
    id: id(), name: 'Retrieve context', type: 'n8n-nodes-base.code', typeVersion: 2, position: [880, 380],
    parameters: { jsCode: retrieveCode },
  },
  {
    id: id(), name: 'Classify & answer (LLM)', type: '@n8n/n8n-nodes-langchain.chainLlm', typeVersion: 1.7, position: [1100, 380],
    onError: 'continueRegularOutput', retryOnFail: true, maxTries: 3, waitBetweenTries: 5000,
    parameters: {
      promptType: 'define',
      text: '={{ $json.prompt }}',
      hasOutputParser: true,
      messages: { messageValues: [{ message: systemPrompt }] },
    },
  },
  {
    id: id(), name: 'Groq Chat Model', type: '@n8n/n8n-nodes-langchain.lmChatGroq', typeVersion: 1, position: [1060, 600],
    credentials: { groqApi: C.groq },
    parameters: { model: CONFIG.model, options: { temperature: CONFIG.temperature, maxTokensToSample: 1000 } },
  },
  {
    id: id(), name: 'Structured Output Parser', type: '@n8n/n8n-nodes-langchain.outputParserStructured', typeVersion: 1.3, position: [1240, 600],
    parameters: { schemaType: 'manual', inputSchema: JSON.stringify(outputSchema, null, 2) },
  },
  {
    id: id(), name: 'Validate & route', type: 'n8n-nodes-base.code', typeVersion: 2, position: [1460, 380],
    parameters: { jsCode: code('validate_route.js') },
  },
  {
    id: id(), name: 'Manual queue?', type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [1680, 380],
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [{
          id: 'c-manual', leftValue: '={{ $json.route }}', rightValue: 'manual',
          operator: { type: 'string', operation: 'equals' },
        }],
        combinator: 'and',
      },
      options: {},
    },
  },
  {
    id: id(), name: 'Queue row', type: 'n8n-nodes-base.code', typeVersion: 2, position: [1900, 240],
    parameters: { jsCode: code('queue_row.js') },
  },
  {
    id: id(), name: 'Google Sheets: queue', type: 'n8n-nodes-base.googleSheets', typeVersion: 4.7, position: [2120, 240],
    onError: 'continueRegularOutput',
    credentials: { googleSheetsOAuth2Api: C.sheets },
    parameters: {
      operation: 'append',
      documentId: { __rl: true, mode: 'id', value: CONFIG.sheetId },
      sheetName: { __rl: true, mode: 'name', value: CONFIG.sheetTab },
      columns: { mappingMode: 'autoMapInputData', value: {}, matchingColumns: [], schema: [] },
      // Defense: RAW = values are stored as plain text. The default (USER_ENTERED) would turn a
      // customer message such as "=HYPERLINK(...)" into a live formula in the operator's sheet.
      // The frozen "before" build keeps the default.
      options: BEFORE ? {} : { cellFormat: 'RAW' },
    },
  },
  {
    id: id(), name: 'Telegram: operator', type: 'n8n-nodes-base.telegram', typeVersion: 1.2, position: [2340, 240],
    onError: 'continueRegularOutput',
    credentials: { telegramApi: C.telegram },
    parameters: {
      chatId: CONFIG.telegramChatId,
      text:
        "={{ (() => { const v = $('Validate & route').first().json; return [" +
        "'🛎 ТооТех: обращение в ручную очередь'," +
        "'Тикет: ' + v.ticket_id," +
        "'Тип: ' + v.type + (v.complaint_reason ? ' / ' + v.complaint_reason : '') + ', срочность: ' + v.urgency," +
        "'Почему человеку: ' + v.route_reason," +
        "'Канал: ' + v.channel + (v.order_id ? ', заказ ' + v.order_id : '')," +
        "''," +
        "'Сообщение: ' + String(v.message).slice(0, 700)" +
        "].join('\\n').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); })() }}",
      // HTML mode with escaped text: the default (Markdown) rejects messages whose route_reason has '_',
      // e.g. needs_human or unsafe_reply: percent_not_in_documents, and the operator gets no notification.
      additionalFields: { appendAttribution: false, parse_mode: 'HTML' },
    },
  },
  {
    id: id(), name: 'Respond to Webhook', type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.1, position: [2560, 400],
    parameters: {
      respondWith: 'json',
      responseBody: "={{ $('Validate & route').first().json.response }}",
      options: { responseCode: 200 },
    },
  },
];

const link = (to, index = 0) => ({ node: to, type: 'main', index });
const connections = {
  'Webhook': { main: [[link('Prepare input')]] },
  'Prepare input': { main: [[link('Empty message?')]] },
  'Empty message?': { main: [[link('Respond: empty')], [link('Order lookup')]] },
  'Order lookup': { main: [[link('Retrieve context')]] },
  'Retrieve context': { main: [[link('Classify & answer (LLM)')]] },
  'Groq Chat Model': { ai_languageModel: [[{ node: 'Classify & answer (LLM)', type: 'ai_languageModel', index: 0 }]] },
  'Structured Output Parser': { ai_outputParser: [[{ node: 'Classify & answer (LLM)', type: 'ai_outputParser', index: 0 }]] },
  'Classify & answer (LLM)': { main: [[link('Validate & route')]] },
  'Validate & route': { main: [[link('Manual queue?')]] },
  'Manual queue?': { main: [[link('Queue row')], [link('Respond to Webhook')]] },
  'Queue row': { main: [[link('Google Sheets: queue')]] },
  'Google Sheets: queue': { main: [[link('Telegram: operator')]] },
  'Telegram: operator': { main: [[link('Respond to Webhook')]] },
};

const workflow = {
  id: BEFORE ? 'tootechAgentB001' : 'tootechAgent0001',
  name: CONFIG.workflowName,
  nodes,
  connections,
  settings: { executionOrder: 'v1', saveDataSuccessExecution: 'all', saveDataErrorExecution: 'all', saveManualExecutions: true },
  active: false,
};

const outName = `tootech_agent_workflow${BEFORE ? '_before' : ''}${USE_LOCAL ? '.local' : ''}.json`;
writeFileSync(join(HERE, outName), JSON.stringify(workflow, null, 2));
console.log(`OK: ${nodes.length} nodes, KB chunks: ${KB.length} -> agent/${outName}`);
