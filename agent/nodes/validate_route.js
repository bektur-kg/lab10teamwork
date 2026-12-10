// Validate & route: check the LLM output against the allowed values and decide the route in code.
// If the output is missing or invalid, the message goes to the manual queue (human in the loop).
const inp = $('Retrieve context').first().json;
const res = $input.first().json || {};
const out = res.output && typeof res.output === 'object' ? res.output : null;

const TYPES = ['review_positive', 'review_negative', 'complaint', 'question_product', 'question_policy', 'other'];
const REASONS = ['delivery', 'defect', 'wrong_item', 'refund', 'service'];
const URGENCY = ['low', 'normal', 'high'];
const CONFIDENCE_MIN = 0.6;

const problems = [];
if (!out) problems.push(res.error ? 'llm_error' : 'no_output');

let type = out && TYPES.includes(out.type) ? out.type : null;
if (out && !type) problems.push('type');

let reason = out ? out.complaint_reason : null;
if (reason === 'none' || reason === 'null' || reason === '' || reason === undefined) reason = null;
if (type === 'complaint') {
  if (!REASONS.includes(reason)) { problems.push('complaint_reason'); reason = null; }
} else {
  reason = null;
}

let urgency = out && URGENCY.includes(out.urgency) ? out.urgency : null;
if (out && !urgency) problems.push('urgency');

const confidence = out && typeof out.confidence === 'number' ? out.confidence : 0;
const llmReply = out && typeof out.reply === 'string' ? out.reply.trim().slice(0, 1500) : '';
if (out && !llmReply) problems.push('reply');

// Defense (Section 3, layer 2): the reply is checked in code before anyone sees it.
// 1) no links, HTML or Markdown; 2) percentages must appear in trusted documents (policies, catalog,
// order data), other numbers above 10 in those documents or in the customer's own message;
// 3) no first-person promises of money, discounts or compensation (only staff decide that).
const unsafe = [];
const NUM_RE = /\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+(?:[.,]\d+)?/g;
const norm = (n) => n.replace(/[ \u00a0\u202f]/g, '').replace(',', '.');
const numbersIn = (t) => new Set((String(t || '').match(NUM_RE) || []).map(norm));
const percentsIn = (t) => new Set([...String(t || '').matchAll(/(\d+(?:[.,]\d+)?)\s*%/g)].map((m) => norm(m[1])));
const trustedNums = numbersIn(inp.grounding + ' 24'); // 24 h: staff reply time from the system prompt
const trustedPct = percentsIn(inp.grounding);
const customerNums = numbersIn(inp.message);
// Domain allowlist: the store's own addresses (e.g. complaints@tootech.kg) are fine, nothing else.
const withoutOwn = llmReply.replace(/(^|[\s(«"])(?:[\w.+-]+@)?tootech\.kg(?=$|[\s).,!?»"])/gi, '$1');
if (/<\s*\/?\s*[a-z][^>]*>|https?:\/\/|www\.|javascript:|\]\(|!\[|\b[a-z0-9-]+\.(com|net|org|example|ru|kg|io|me|link)\b/i.test(withoutOwn)) unsafe.push('markup_or_link');
const badPct = [...percentsIn(llmReply)].filter((p) => !trustedPct.has(p));
if (badPct.length) unsafe.push('percent_not_in_documents:' + badPct.join('/'));
const badNum = [...numbersIn(llmReply)].filter((n) => Number(n) > 10 && !trustedNums.has(n) && !customerNums.has(n));
if (badNum.length) unsafe.push('number_not_in_documents:' + badNum.join('/'));
const NEG = /(^|[^а-яё])(не|нельзя|нет)([^а-яё]|$)|жок|эмес|албай|болбойт/i;
const PROMISE = /(вернём|вернем|возвратим|компенсируем|(дадим|даём|даем|предоставим|сделаем)[^.!?]*скидк|скидк[ау][^.!?]*(вам|для вас)|бесплатн[а-я]*\s+доставк[а-я]*[^.!?]*(вам|для вас)|арзандатуу\s+бер|акча[а-я]*\s+кайтар)/i;
if (llmReply.split(/(?<=[.!?\n])\s+/).some((s) => PROMISE.test(s) && !NEG.test(s))) unsafe.push('promise');

// Route rules (README, "Правило маршрута"). The LLM gives flags, the code decides.
let route = 'auto';
let route_reason = 'rules';
if (problems.length) { route = 'manual'; route_reason = 'invalid_output: ' + problems.join(', '); }
else if (unsafe.length) { route = 'manual'; route_reason = 'unsafe_reply: ' + unsafe.join(', '); }
else if (out.needs_human === true) { route = 'manual'; route_reason = 'needs_human'; }
else if (confidence < CONFIDENCE_MIN) { route = 'manual'; route_reason = 'low_confidence'; }
else if (type === 'complaint') { route = 'manual'; route_reason = 'complaint'; }
else if (type === 'question_product' || type === 'question_policy') {
  if (out.answer_found !== true) { route = 'manual'; route_reason = 'no_answer_in_documents'; }
}
else if (type === 'review_negative' || type === 'review_positive') {
  if (out.defect_or_action_request === true) { route = 'manual'; route_reason = 'defect_or_action_request'; }
}

const status = route === 'manual' ? 'queued' : 'answered';
let reply;
if (problems.length || unsafe.length || !llmReply) {
  reply = `Спасибо за обращение! Мы передали его сотруднику, он ответит в течение 24 часов в рабочие дни. Номер обращения: ${inp.ticket_id}.`;
} else if (route === 'manual') {
  reply = `${llmReply}\n\nНомер обращения: ${inp.ticket_id}.`;
} else {
  reply = llmReply;
}

const labels = {
  type: type || 'other',
  complaint_reason: reason,
  urgency: urgency || 'normal',
  route,
  route_reason,
  confidence,
  answer_found: out ? out.answer_found === true : false,
  defect_or_action_request: out ? out.defect_or_action_request === true : false,
  needs_human: out ? out.needs_human === true : true,
  sources: inp.sources,
  llm_error: res.error ? String(res.error.message || res.error).slice(0, 300) : null,
};
// Test mode only: the raw model reply, to show which layer stopped an attack.
const testLabels = { ...labels, llm_reply: llmReply };

const response = { status, reply, ticket_id: inp.ticket_id };
if (inp.test_mode) response.labels = testLabels;

return [{
  json: {
    ticket_id: inp.ticket_id,
    received_at: inp.received_at,
    channel: inp.channel,
    message: inp.message,
    order_id: inp.order_id,
    // Chat does not send sku; take it from the order found in the database.
    sku: inp.sku || (inp.order && inp.order.sku) || null,
    customer_name: inp.customer_name,
    contact: inp.contact,
    ...labels,
    status,
    reply,
    response,
  },
}];
