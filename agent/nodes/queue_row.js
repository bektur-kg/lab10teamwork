// Queue row: one flat row for the operator's Google Sheet (tab "tootech_queue").
const v = $('Validate & route').first().json;
return [{
  json: {
    ticket_id: v.ticket_id,
    received_at: v.received_at,
    channel: v.channel,
    type: v.type,
    complaint_reason: v.complaint_reason || '',
    urgency: v.urgency,
    route_reason: v.route_reason,
    order_id: v.order_id || '',
    sku: v.sku || '',
    customer_name: v.customer_name,
    contact: v.contact,
    message: v.message,
    draft_reply: v.reply,
    status: 'new',
  },
}];
