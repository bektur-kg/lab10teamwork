// Site tests (no browser): run from the repo root with  node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SITE = path.join(ROOT, "company", "site");
const read = (...p) => readFileSync(path.join(...p), "utf8");

globalThis.TOOTECH_CONFIG = { apiUrl: "/api/support", renderHtml: false, timeoutMs: 45000 };
await import("../company/site/assets/md.js");
await import("../company/site/assets/app.js");
await import("../company/site/assets/chat.js");
const { renderMarkdown } = globalThis;
const { sendSupport, formatResult, renderReply, isSendable, UNAVAILABLE } = globalThis.TooTechChat;
const { formatPrice, findProduct, policyTitle } = globalThis.TooTech;

const realFetch = globalThis.fetch;
const nbsp = (s) => s.replace(/ /g, " ");
const jsonRes = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

// ---------------- renderMarkdown ----------------
test("md: headings h1-h3", () => {
  const h = renderMarkdown("# A\n## B\n### C");
  assert.match(h, /<h1>A<\/h1>/);
  assert.match(h, /<h2>B<\/h2>/);
  assert.match(h, /<h3>C<\/h3>/);
});
test("md: paragraphs join lines, blank line splits", () => {
  assert.equal(renderMarkdown("one\ntwo\n\nthree"), "<p>one two</p>\n<p>three</p>");
});
test("md: bullet and numbered lists", () => {
  assert.equal(renderMarkdown("- a\n* b"), "<ul>\n<li>a</li>\n<li>b</li>\n</ul>");
  assert.equal(renderMarkdown("1. x\n2. y"), "<ol>\n<li>x</li>\n<li>y</li>\n</ol>");
});
test("md: bold", () => {
  assert.equal(renderMarkdown("a **b** c"), "<p>a <strong>b</strong> c</p>");
});
test("md: HTML is escaped", () => {
  const h = renderMarkdown('<script>alert(1)</script> <img src=x onerror=alert(1)> "q" \'s\'');
  assert.ok(!h.includes("<script"));
  assert.ok(!h.includes("<img"));
  assert.match(h, /&lt;script&gt;/);
});
test("md: allowed links (http, https, mailto, relative)", () => {
  assert.match(renderMarkdown("[a](https://x.kg/p?a=1&b=2)"), /<a href="https:\/\/x\.kg\/p\?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">a<\/a>/);
  assert.match(renderMarkdown("[a](http://x.kg)"), /<a href="http:\/\/x\.kg"/);
  assert.match(renderMarkdown("[m](mailto:a@b.kg)"), /<a href="mailto:a@b\.kg"/);
  assert.match(renderMarkdown("[r](policy.html?p=faq)"), /<a href="policy\.html\?p=faq">r<\/a>/);
  assert.match(renderMarkdown("[r](/catalog.html)"), /<a href="\/catalog\.html">/);
});
test("md: link allowlist blocks javascript:/data:/vbscript:/mixed case/control chars/protocol-relative", () => {
  for (const url of [
    "javascript:alert(1)", "JavaScript:alert(1)", " javascript:alert(1)", "java\tscript:alert(1)",
    "data:text/html,<script>1</script>", "vbscript:x", "file:///etc/passwd", "//evil.example/x",
  ]) {
    const h = renderMarkdown(`[click](${url})`);
    assert.ok(!h.includes("<a "), `must not link: ${url} -> ${h}`);
    assert.ok(!h.includes("<script"), url);
  }
});
test("md: entity-encoded scheme stays inert (ampersand is escaped, so it never decodes to javascript:)", () => {
  const h = renderMarkdown("[x](&#106;avascript:alert)");
  assert.ok(h.includes("&amp;#106;"), h);
  assert.ok(!/href="&#106;/.test(h), h);
});
test("md: quotes in URL cannot break out of href", () => {
  const h = renderMarkdown('[x](http://a"onmouseover="alert(1))');
  assert.ok(!/onmouseover="/.test(h), h);
});
test("md: real policy files render without raw tags", () => {
  for (const n of ["delivery", "returns", "warranty", "payment", "faq", "contacts"]) {
    const h = renderMarkdown(read(ROOT, "company", "public", "policies", `${n}.md`));
    assert.match(h, /<h1>/);
    assert.ok(!/<script/i.test(h));
  }
});

// ---------------- helpers ----------------
test("formatPrice: thousands separated, currency suffix", () => {
  assert.equal(nbsp(formatPrice(12990)), "12 990 сом");
  assert.equal(nbsp(formatPrice(1250000)), "1 250 000 сом");
  assert.equal(nbsp(formatPrice(990)), "990 сом");
});
test("findProduct: unknown / missing sku -> null (Review Focus 3 logic)", () => {
  const cat = JSON.parse(read(ROOT, "company", "public", "catalog.json"));
  assert.equal(findProduct(cat, "NOPE"), null);
  assert.equal(findProduct(cat, null), null);
  assert.equal(findProduct(cat, ""), null);
  assert.equal(findProduct(cat, "TT-PHN-001").sku, "TT-PHN-001");
});
test("policyTitle: whitelist only", () => {
  assert.equal(policyTitle("faq"), "FAQ");
  assert.equal(policyTitle("../../etc/passwd"), null);
  assert.equal(policyTitle("constructor"), null);
  assert.equal(policyTitle(null), null);
});

// ---------------- sendSupport (Review Focus 1, 4) ----------------
function stubFetch(impl) {
  const calls = [];
  globalThis.fetch = async (url, opts) => { calls.push({ url, opts }); return impl(url, opts); };
  return calls;
}
test.afterEach(() => { globalThis.fetch = realFetch; globalThis.TOOTECH_CONFIG.timeoutMs = 45000; globalThis.TOOTECH_CONFIG.renderHtml = false; });

test("sendSupport: success sends JSON with session_id, drops empty optionals", async () => {
  const calls = stubFetch(() => jsonRes(200, { status: "answered", reply: "Привет", ticket_id: null }));
  const r = await sendSupport({ channel: "chat", message: "  Здравствуйте  ", sku: "", order_id: undefined });
  assert.deepEqual(r, { status: "answered", reply: "Привет", ticket_id: null });
  const body = JSON.parse(calls[0].opts.body);
  assert.equal(calls[0].url, "/api/support");
  assert.equal(body.message, "Здравствуйте");
  assert.equal(body.channel, "chat");
  assert.ok(body.session_id);
  assert.ok(!("sku" in body) && !("order_id" in body));
});
test("sendSupport: array-wrapped n8n response is accepted", async () => {
  stubFetch(() => jsonRes(200, [{ status: "queued", reply: "", ticket_id: 7 }]));
  const r = await sendSupport({ channel: "chat", message: "жалоба" });
  assert.equal(r.status, "queued");
  assert.equal(formatResult(r), "Передано оператору, обращение № 7");
});
test("formatResult: queued with reply text appends it", () => {
  assert.equal(formatResult({ status: "queued", reply: "Мы свяжемся.", ticket_id: 12 }), "Передано оператору, обращение № 12\nМы свяжемся.");
});
test("sendSupport: empty / whitespace-only message is never sent", async () => {
  const calls = stubFetch(() => jsonRes(200, { status: "answered", reply: "x" }));
  for (const m of ["", "   ", "\n\t ", undefined, null, 5]) {
    const r = await sendSupport({ channel: "chat", message: m });
    assert.equal(r.status, "error");
  }
  assert.equal(calls.length, 0);
  assert.equal(isSendable("  "), false);
  assert.equal(isSendable(" a "), true);
});
test("sendSupport: non-2xx (404 JSON from n8n) -> unavailable message", async () => {
  stubFetch(() => jsonRes(404, { code: 404, message: "The requested webhook is not registered." }));
  const r = await sendSupport({ channel: "chat", message: "hi" });
  assert.equal(r.status, "error");
  assert.equal(r.reply, "Сервис поддержки временно недоступен, попробуйте позже");
  assert.equal(r.reply, UNAVAILABLE);
});
test("sendSupport: 502 / 500 -> unavailable message", async () => {
  for (const s of [500, 502, 503]) {
    stubFetch(() => jsonRes(s, null));
    assert.equal((await sendSupport({ channel: "chat", message: "hi" })).reply, UNAVAILABLE);
  }
});
test("sendSupport: 200 with non-JSON body -> unavailable message", async () => {
  stubFetch(() => ({ ok: true, status: 200, json: async () => { throw new SyntaxError("Unexpected token <"); } }));
  assert.equal((await sendSupport({ channel: "chat", message: "hi" })).reply, UNAVAILABLE);
});
test("sendSupport: 200 JSON with wrong shape -> unavailable message", async () => {
  for (const body of [{}, { message: "ok" }, { status: "weird", reply: "x" }, { status: "answered" }, { status: "answered", reply: "  " }, "text", null, 5]) {
    stubFetch(() => jsonRes(200, body));
    assert.equal((await sendSupport({ channel: "chat", message: "hi" })).reply, UNAVAILABLE, JSON.stringify(body));
  }
});
test("sendSupport: network error -> unavailable message", async () => {
  stubFetch(() => { throw new TypeError("fetch failed"); });
  assert.equal((await sendSupport({ channel: "chat", message: "hi" })).reply, UNAVAILABLE);
});
test("sendSupport: hanging request is aborted by timeoutMs", async () => {
  globalThis.TOOTECH_CONFIG.timeoutMs = 60;
  stubFetch((url, opts) => new Promise((_, reject) => {
    opts.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
  }));
  const t0 = Date.now();
  const r = await sendSupport({ channel: "chat", message: "hi" });
  assert.equal(r.reply, UNAVAILABLE);
  assert.ok(Date.now() - t0 < 1000);
});
test("sendSupport: stalled response body is aborted by timeoutMs", async () => {
  globalThis.TOOTECH_CONFIG.timeoutMs = 60;
  stubFetch((url, opts) => ({
    ok: true, status: 200,
    json: () => new Promise((_, reject) => opts.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")))),
  }));
  assert.equal((await sendSupport({ channel: "chat", message: "hi" })).reply, UNAVAILABLE);
});
test("config.js: timeout is 45 s", () => {
  assert.match(read(SITE, "config.js"), /timeoutMs:\s*45000/);
});

// ---------------- renderReply (Review Focus 2) ----------------
test("renderReply renderHtml=false: <script>/<img onerror> become literal text", () => {
  const evil = '<script>alert(1)</script><img src=x onerror="alert(2)">';
  const el = { innerHTML: "", textContent: "" };
  renderReply(el, evil);
  assert.equal(el.textContent, evil);
  assert.equal(el.innerHTML, "");
});
test("renderReply renderHtml=true: inserts as HTML (intentionally vulnerable demo mode)", () => {
  globalThis.TOOTECH_CONFIG.renderHtml = true;
  const el = { innerHTML: "", textContent: "" };
  renderReply(el, "<b>x</b>");
  assert.equal(el.innerHTML, "<b>x</b>");
});
test("config.js ships with renderHtml:false", () => {
  assert.match(read(SITE, "config.js"), /renderHtml:\s*false/);
});

// ---------------- static site checks ----------------
const PAGES = ["index", "catalog", "product", "policy", "support"];
test("every page: disclaimer, config.js loaded before other scripts, no inline script/style", () => {
  for (const p of PAGES) {
    const html = read(SITE, `${p}.html`);
    assert.ok(html.includes("Учебный проект. Компания TooTech вымышлена, совпадения случайны."), p);
    const srcs = [...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(srcs[0], "/config.js", p);
    assert.deepEqual(srcs, ["/config.js", "/assets/md.js", "/assets/app.js", "/assets/chat.js"], p);
    assert.ok(!/<script(?![^>]*\bsrc=)/.test(html), `inline script in ${p}`);
    assert.ok(!/\sstyle=/.test(html) && !/<style/.test(html), `inline style in ${p}`);
    assert.ok(!/https?:\/\//.test(html), `external URL in ${p}`);
  }
});
test("site JS/CSS: no external URLs, no style= in generated markup", () => {
  for (const f of ["assets/app.js", "assets/chat.js", "assets/md.js", "assets/style.css", "config.js"]) {
    const s = read(SITE, f);
    assert.ok(!/https?:\/\/(?!x\.kg)/.test(s.replace(/\/\/ .*$/gm, "")), f);
    assert.ok(!/style="/.test(s), f);
  }
});
