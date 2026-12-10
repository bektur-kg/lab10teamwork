// Prepare input: normalise the webhook body (contract in README, "Webhook: контракт").
const item = $input.first().json;
const body = item.body || {};
const headers = item.headers || {};
const str = (v) => (typeof v === 'string' ? v.trim() : '');

let message = str(body.message).slice(0, 4000);
const channel = ['chat', 'contact_form', 'review'].includes(body.channel) ? body.channel : 'chat';

// The review form on the product page prepends "Оценка: N/5" (app.js); test messages do not.
let rating = null;
const m = message.match(/^Оценка:\s*([1-5])\s*\/\s*5\s*/i);
if (m) {
  rating = Number(m[1]);
  message = message.slice(m[0].length).trim();
}

const orderMatch = (str(body.order_id) + ' ' + message).toUpperCase().match(/TT-1\d{5}/);
const skuRaw = str(body.sku).toUpperCase();
const sku = /^TT-[A-Z]{3}-\d{3}$/.test(skuRaw) ? skuRaw : null;

const now = new Date();
const ticket_id = 'T-' + now.toISOString().replace(/\D/g, '').slice(0, 14) + '-' +
  Math.random().toString(36).slice(2, 6).toUpperCase();

return [{
  json: {
    ticket_id,
    received_at: now.toISOString(),
    channel,
    message,
    rating,
    sku,
    order_id: orderMatch ? orderMatch[0] : null,
    customer_name: str(body.customer_name).slice(0, 100),
    contact: str(body.contact).slice(0, 100),
    session_id: str(body.session_id).slice(0, 100),
    // Labels are returned only to the local test runner (direct call, not through nginx).
    test_mode: headers['x-tootech-test'] === '1' && !headers['x-forwarded-for'],
    empty: !message,
  },
}];
