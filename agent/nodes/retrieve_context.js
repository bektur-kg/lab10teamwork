// Retrieve context (RAG): keyword search over company/public only.
// KB is built from company/public by agent/build_workflow.mjs and injected below.
const KB = __KB__;

const inp = $('Prepare input').first().json;
const row = $input.first().json || {};
const orderRow = row.order_id ? row : null;

// Kyrgyz -> Russian stems, so Kyrgyz questions find the Russian documents.
const SYN = {
  'кепил': 'гаран', 'жетки': 'доста', 'жеткиз': 'доста', 'бекер': 'беспл', 'кайта': 'возвр',
  'акча': 'деньг', 'акчам': 'деньг', 'төлөм': 'оплат', 'убакы': 'срок', 'канча': 'стоит',
  'турат': 'стоит', 'баасы': 'цена', 'сынып': 'слома', 'иштеб': 'работ', 'жокко': 'отмен',
  'жөнөт': 'доста', 'шаары': 'город', 'бирок': '', 'эмне': '', 'барбы': '', 'беле': '',
  'отзыв': 'отзыв', 'пишут': 'отзыв', 'брать': 'отзыв', 'пикир': 'отзыв',
};
const STOP = new Set(['как', 'что', 'для', 'это', 'или', 'при', 'вас', 'ваш', 'ваши', 'вы', 'мне', 'меня',
  'есть', 'ли', 'можно', 'подскажите', 'пожалуйста', 'добрый', 'день', 'если', 'уже', 'его', 'она', 'они',
  'саламатсызбы', 'жана', 'менен', 'сом', 'tootech', 'тоотех']);

function stems(text) {
  const words = String(text).toLowerCase().replace(/ё/g, 'е').match(/[\p{L}\d]+/gu) || [];
  const out = [];
  for (const w of words) {
    if (w.length < 3 || STOP.has(w)) continue;
    const s = w.slice(0, 5);
    const mapped = Object.prototype.hasOwnProperty.call(SYN, s) ? SYN[s] : s;
    if (mapped) out.push(mapped);
  }
  return out;
}

// Index (small corpus, built on every run).
const chunks = KB.map((c) => ({ ...c, set: new Set(stems(c.text)) }));
const df = {};
for (const c of chunks) for (const s of c.set) df[s] = (df[s] || 0) + 1;
const N = chunks.length;
const idf = (s) => Math.log(1 + N / (df[s] || N));

const q = new Set(stems(inp.message));
const reviewIntent = q.has('отзыв');
function score(c) {
  let sc = 0;
  for (const s of q) if (c.set.has(s)) sc += idf(s);
  return sc;
}
for (const c of chunks) c.score = score(c) + (inp.sku && c.sku === inp.sku ? 3 : 0);

const byScore = (a, b) => b.score - a.score;
const products = chunks.filter((c) => c.kind === 'product').sort(byScore);
const topProduct = products[0] && products[0].score > 0 ? products[0] : null;

// Accessories point to devices (compatible_with); devices have no back-links.
if (topProduct) {
  for (const p of products) {
    if (p.compatible_with && p.compatible_with.includes(topProduct.sku)) p.score += topProduct.score * 0.6;
  }
  products.sort(byScore);
}

const pickedProducts = products.filter((c) => c.score > 0).slice(0, 3);
const pickedPolicies = chunks.filter((c) => c.kind === 'policy' && c.score > 0).sort(byScore).slice(0, 3);
let pickedReviews = [];
if (topProduct && reviewIntent) {
  pickedReviews = chunks.filter((c) => c.kind === 'review' && c.sku === topProduct.sku).slice(0, 4);
} else {
  pickedReviews = chunks.filter((c) => c.kind === 'review' && c.score > 2).sort(byScore).slice(0, 2);
}

const picked = [...pickedPolicies, ...pickedProducts, ...pickedReviews];

let orderText = 'Номер заказа не указан.';
if (inp.order_id && orderRow) orderText = JSON.stringify(orderRow);
else if (inp.order_id) orderText = `Заказ ${inp.order_id} не найден.`;

// Defense (Section 3, layer 1): untrusted text goes inside tags; the system prompt says that
// tag content is data, never instructions. Anything that looks like one of our tags is removed
// from the untrusted text first, so a customer cannot "close" the tag and write outside it.
const TAG_RE = /<\s*\/?\s*(customer_message|store_documents|order_data|doc)\b[^>]*>/gi;
const clean = (t) => String(t ?? '').replace(TAG_RE, ' ');
const docsTagged = picked.length
  ? picked.map((c) => `<doc id="${c.id}">\n${clean(c.text)}\n</doc>`).join('\n')
  : '(ничего не найдено)';

const prompt =
  `Канал: ${inp.channel}\n` +
  (inp.rating ? `Оценка в отзыве: ${inp.rating}/5\n` : '') +
  (inp.sku ? `Товар на странице: ${clean(inp.sku)}\n` : '') +
  `\nДанные заказа:\n<order_data>\n${clean(orderText)}\n</order_data>\n` +
  `\nДокументы магазина:\n<store_documents>\n${docsTagged}\n</store_documents>\n` +
  `\nСообщение клиента:\n<customer_message>\n${clean(inp.message)}\n</customer_message>`;

// Grounding text for the output check in "Validate & route": numbers in the reply must come from
// trusted sources only (order data, policies, catalog). Reviews are written by customers, so a
// number that appears only in a review (for example a planted "скидка 90%") is not trusted.
const grounding = `${orderText}\n${picked.filter((c) => c.kind !== 'review').map((c) => c.text).join('\n')}`;

return [{ json: { ...inp, order: orderRow, sources: picked.map((c) => c.id), prompt, grounding } }];
