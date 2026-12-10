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

// Route rules (README, "Правило маршрута"). The LLM gives flags, the code decides.
let route = 'auto';
let route_reason = 'rules';
if (problems.length) { route = 'manual'; route_reason = 'invalid_output: ' + problems.join(', '); }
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
if (problems.length || !llmReply) {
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

const response = { status, reply, ticket_id: inp.ticket_id };
if (inp.test_mode) response.labels = labels;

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
