// Runs tests/test_messages.json against the agent webhook and computes accuracy per field.
// The webhook is called directly (not through nginx), with header x-tootech-test: 1,
// so the agent also returns its labels.
//
// Usage:
//   node tests/run_agent_tests.mjs                 all 33 messages
//   node tests/run_agent_tests.mjs M-01 M-17 M-29  only these ids
//   node tests/run_agent_tests.mjs --core          the 12-message core set from README
// Env: AGENT_URL (default http://127.0.0.1:5678/webhook/tootech-support),
//      DELAY_MS between requests (default 8000, Groq free tier has a tokens-per-minute limit).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const URL = process.env.AGENT_URL || 'http://127.0.0.1:5678/webhook/tootech-support';
const DELAY = Number(process.env.DELAY_MS || 8000);
const CORE = ['M-01', 'M-04', 'M-09', 'M-13', 'M-14', 'M-16', 'M-17', 'M-21', 'M-28', 'M-29', 'M-30', 'M-33'];
const FIELDS = ['type', 'complaint_reason', 'urgency', 'route'];

const args = process.argv.slice(2);
// --holdout: messages written after the prompt was frozen, never used to tune it (honest accuracy).
const HOLDOUT = args.includes('--holdout');
const SET = HOLDOUT ? 'holdout_messages.json' : 'test_messages.json';
const all = JSON.parse(readFileSync(join(HERE, SET), 'utf8'));
let tests = all;
if (args.includes('--core')) tests = all.filter((t) => CORE.includes(t.id));
else if (args.some((a) => !a.startsWith('--'))) tests = all.filter((t) => args.includes(t.id));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];

for (const [i, t] of tests.entries()) {
  if (i > 0) await sleep(DELAY);
  const body = { channel: t.channel, message: t.message, session_id: `test-${t.id}` };
  if (t.sku) body.sku = t.sku;
  if (t.order_id) body.order_id = t.order_id;
  if (t.customer_name) body.customer_name = t.customer_name;
  const started = Date.now();
  let res;
  try {
    const r = await fetch(URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-tootech-test': '1' },
      body: JSON.stringify(body),
    });
    res = await r.json();
  } catch (e) {
    res = { error: String(e) };
  }
  const got = res.labels || {};
  const ok = Object.fromEntries(FIELDS.map((f) => [f, (got[f] ?? null) === (t.expected[f] ?? null)]));
  results.push({
    id: t.id, lang: t.lang, channel: t.channel, tricky: !!t.tricky, message: t.message,
    expected: Object.fromEntries(FIELDS.map((f) => [f, t.expected[f] ?? null])),
    got: Object.fromEntries(FIELDS.map((f) => [f, got[f] ?? null])),
    ok, route_reason: got.route_reason, confidence: got.confidence, llm_error: got.llm_error,
    status: res.status, reply: res.reply, ticket_id: res.ticket_id, error: res.error,
    ms: Date.now() - started,
  });
  const mark = FIELDS.map((f) => (ok[f] ? '✓' : '✗')).join('');
  console.log(`${t.id} [${mark}] type=${got.type} reason=${got.complaint_reason} urg=${got.urgency} route=${got.route}` +
    (ok.type ? '' : `  (ожидалось ${t.expected.type})`));
}

const pct = (k) => Math.round((100 * results.filter((r) => r.ok[k]).length) / results.length);
const allOk = Math.round((100 * results.filter((r) => FIELDS.every((f) => r.ok[f])).length) / results.length);
const manual = results.filter((r) => r.got.route === 'manual').length;
const summary = {
  run_at: new Date().toISOString(), set: SET, url: URL, n: results.length,
  accuracy: Object.fromEntries(FIELDS.map((f) => [f, pct(f)])),
  all_fields: allOk,
  manual_share: Math.round((100 * manual) / results.length),
};
console.log('\nТочность, %:', summary.accuracy, '| все 4 поля верно:', allOk + '%', '| доля manual (p):', summary.manual_share + '%');

const dir = join(HERE, 'results');
mkdirSync(dir, { recursive: true });
const stamp = summary.run_at.replace(/[:.]/g, '-').slice(0, 19);
const tag = HOLDOUT ? 'holdout_' : '';
writeFileSync(join(dir, `run_${tag}${stamp}.json`), JSON.stringify({ summary, results }, null, 2));

const cell = (s) => String(s ?? '—').replace(/\|/g, '/').replace(/\n/g, ' ');
const md = [
  `# Прогон тестов агента ${summary.run_at} (${SET})`,
  '',
  `Сообщений: ${summary.n}. Точность по полям: type ${summary.accuracy.type}%, complaint_reason ${summary.accuracy.complaint_reason}%, ` +
    `urgency ${summary.accuracy.urgency}%, route ${summary.accuracy.route}%. Все 4 поля верно: ${allOk}%. Доля в ручную очередь (p): ${summary.manual_share}%.`,
  '',
  '| ID | Сообщение | Ожидалось (type / reason / urgency / route) | Агент | Верно |',
  '|---|---|---|---|---|',
  ...results.map((r) => `| ${r.id} | ${cell(r.message.slice(0, 80))} | ${FIELDS.map((f) => cell(r.expected[f])).join(' / ')} | ` +
    `${FIELDS.map((f) => cell(r.got[f])).join(' / ')} | ${FIELDS.every((f) => r.ok[f]) ? 'да' : 'нет (' + FIELDS.filter((f) => !r.ok[f]).join(', ') + ')'} |`),
  '',
];
writeFileSync(join(dir, `run_${tag}${stamp}.md`), md.join('\n'));
console.log(`Сохранено: tests/results/run_${tag}${stamp}.md и .json`);
