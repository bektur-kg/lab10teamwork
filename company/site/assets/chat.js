// Support transport + chat widget.
// sendSupport() / formatResult() / renderReply() / isSendable() are DOM-free
// (usable from Node tests); the widget and form wiring only run in a browser.
(function (g) {
  "use strict";

  var UNAVAILABLE = "Сервис поддержки временно недоступен, попробуйте позже";
  var BOT_NAME = "Поддержка ТооТех";
  var SESSION_KEY = "tootech_session_id";
  var LOG_KEY = "tootech_chat_log";

  function cfg() {
    var c = g.TOOTECH_CONFIG || {};
    var t = Number(c.timeoutMs);
    return {
      apiUrl: c.apiUrl || "/api/support",
      renderHtml: c.renderHtml === true,
      timeoutMs: t > 0 ? t : 45000,
    };
  }

  function isSendable(text) {
    return typeof text === "string" && text.trim() !== "";
  }

  // ---- session id (sessionStorage may be blocked: fall back to memory) ----
  var memSession = null;
  function newId() {
    try {
      if (g.crypto && typeof g.crypto.randomUUID === "function") return g.crypto.randomUUID();
    } catch (e) { /* insecure context */ }
    return "s-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
  }
  function getSessionId() {
    try {
      var s = g.sessionStorage.getItem(SESSION_KEY);
      if (s) return s;
    } catch (e) { /* ignore */ }
    if (!memSession) memSession = newId();
    try { g.sessionStorage.setItem(SESSION_KEY, memSession); } catch (e) { /* ignore */ }
    return memSession;
  }

  function failure(reply, extra) {
    return Object.assign({ status: "error", reply: reply, ticket_id: null }, extra || {});
  }

  // Never throws. Resolves {status: "answered"|"queued"|"error", reply, ticket_id}.
  // Timeout, network error, non-2xx, non-JSON or malformed body -> "error"
  // with the standard "service unavailable" message.
  async function sendSupport(payload) {
    var message = payload && typeof payload.message === "string" ? payload.message.trim() : "";
    if (!message) return failure("Введите сообщение", { empty: true });

    var c = cfg();
    var ctrl = new AbortController();
    // The timer stays armed until the body is parsed, so a stalled body aborts too.
    var timer = setTimeout(function () { ctrl.abort(); }, c.timeoutMs);
    try {
      var body = {};
      Object.keys(payload).forEach(function (k) {
        var v = payload[k];
        if (v !== undefined && v !== null && v !== "") body[k] = v;
      });
      body.message = message;
      body.session_id = getSessionId();

      var res = await g.fetch(c.apiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      if (!res.ok) return failure(UNAVAILABLE);
      var data = await res.json();
      if (Array.isArray(data)) data = data[0]; // n8n may wrap the item in an array
      if (!data || typeof data !== "object") return failure(UNAVAILABLE);
      if (data.status !== "answered" && data.status !== "queued") return failure(UNAVAILABLE);
      var reply = typeof data.reply === "string" ? data.reply : "";
      if (data.status === "answered" && reply.trim() === "") return failure(UNAVAILABLE);
      var ticket = data.ticket_id === undefined ? null : data.ticket_id;
      return { status: data.status, reply: reply, ticket_id: ticket };
    } catch (e) {
      return failure(UNAVAILABLE);
    } finally {
      clearTimeout(timer);
    }
  }

  // Text shown to the customer for a sendSupport() result.
  function formatResult(res) {
    if (res.status === "queued") {
      var head = "Передано оператору";
      if (res.ticket_id !== null && res.ticket_id !== undefined && res.ticket_id !== "") {
        head += ", обращение № " + res.ticket_id;
      }
      return res.reply && res.reply.trim() ? head + "\n" + res.reply : head;
    }
    return res.reply;
  }

  // Put reply text into an element.
  function renderReply(el, text) {
    if (cfg().renderHtml) {
      // INTENTIONALLY VULNERABLE (security demo only): with renderHtml=true the
      // bot reply is inserted as HTML, so markup in a reply is interpreted.
      el.innerHTML = text;
    } else {
      el.textContent = text; // safe: literal text, tags are shown as characters
    }
  }

  g.sendSupport = sendSupport;
  g.TooTechChat = {
    UNAVAILABLE: UNAVAILABLE,
    BOT_NAME: BOT_NAME,
    isSendable: isSendable,
    sendSupport: sendSupport,
    formatResult: formatResult,
    renderReply: renderReply,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = g.TooTechChat;

  if (typeof document === "undefined") return; // Node: no DOM wiring

  function h(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  // ---- forms (support page, review form) ----
  // build(form) -> payload; a payload with a blank message is not sent.
  function bindForm(form, build, resultEl) {
    var btn = form.querySelector('button[type="submit"]');
    var inFlight = false;
    form.addEventListener("submit", async function (ev) {
      ev.preventDefault();
      if (inFlight) return;
      var payload = build(form);
      if (!payload || !isSendable(payload.message)) {
        resultEl.className = "form-result error";
        resultEl.textContent = "Введите сообщение";
        return;
      }
      inFlight = true;
      if (btn) btn.disabled = true;
      resultEl.className = "form-result pending";
      resultEl.textContent = "Отправляем…";
      var res = await sendSupport(payload);
      resultEl.className = "form-result " + (res.status === "error" ? "error" : "ok");
      renderReply(resultEl, formatResult(res));
      if (res.status !== "error") form.reset();
      inFlight = false;
      if (btn) btn.disabled = false;
    });
  }
  g.TooTechChat.bindForm = bindForm;

  // ---- chat widget ----
  function loadLog() {
    try {
      var v = JSON.parse(g.sessionStorage.getItem(LOG_KEY) || "[]");
      return Array.isArray(v) ? v : [];
    } catch (e) { return []; }
  }
  function saveLog(log) {
    try { g.sessionStorage.setItem(LOG_KEY, JSON.stringify(log.slice(-60))); } catch (e) { /* ignore */ }
  }

  function buildWidget() {
    var log = loadLog();
    var inFlight = false;

    var fab = h("button", "chat-fab");
    fab.type = "button";
    fab.setAttribute("aria-label", "Открыть чат поддержки");
    fab.setAttribute("aria-expanded", "false");
    fab.innerHTML =
      '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg>';

    var panel = h("section", "chat-panel");
    panel.hidden = true;
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", BOT_NAME);

    var head = h("div", "chat-head");
    var title = h("div", "chat-title");
    title.appendChild(h("strong", "", BOT_NAME));
    title.appendChild(h("span", "chat-sub", "Отвечает ИИ-ассистент. Жалобы и сложные вопросы передаём сотруднику"));
    var close = h("button", "chat-close", "×");
    close.type = "button";
    close.setAttribute("aria-label", "Закрыть чат");
    head.appendChild(title);
    head.appendChild(close);

    var list = h("div", "chat-messages");
    list.setAttribute("aria-live", "polite");

    var form = h("form", "chat-form");
    var input = h("textarea", "chat-input");
    input.rows = 2;
    input.maxLength = 2000;
    input.placeholder = "Напишите сообщение…";
    input.setAttribute("aria-label", "Сообщение");
    var send = h("button", "btn chat-send", "Отправить");
    send.type = "submit";
    form.appendChild(input);
    form.appendChild(send);

    panel.appendChild(head);
    panel.appendChild(list);
    panel.appendChild(form);
    document.body.appendChild(fab);
    document.body.appendChild(panel);

    function scrollDown() { list.scrollTop = list.scrollHeight; }

    function addMessage(role, text, isError, persist) {
      var m = h("div", "msg " + (role === "user" ? "msg-user" : "msg-bot") + (isError ? " msg-error" : ""));
      if (role !== "user") m.appendChild(h("div", "msg-author", BOT_NAME));
      var body = h("div", "msg-text");
      if (role === "user") body.textContent = text; // customer text is always literal
      else renderReply(body, text);
      m.appendChild(body);
      list.appendChild(m);
      scrollDown();
      if (persist) {
        log.push({ role: role, text: text, error: !!isError });
        saveLog(log);
      }
    }

    var typing = null;
    function showTyping() {
      typing = h("div", "msg msg-bot typing");
      typing.setAttribute("aria-label", "Поддержка печатает");
      typing.appendChild(h("span", "dot"));
      typing.appendChild(h("span", "dot"));
      typing.appendChild(h("span", "dot"));
      list.appendChild(typing);
      scrollDown();
    }
    function hideTyping() {
      if (typing && typing.parentNode) typing.parentNode.removeChild(typing);
      typing = null;
    }

    async function submit() {
      if (inFlight) return;
      var text = input.value;
      if (!isSendable(text)) { input.value = ""; return; } // blank: do not send
      text = text.trim();
      inFlight = true;
      send.disabled = true;
      input.value = "";
      addMessage("user", text, false, true);
      showTyping();
      var res = await sendSupport({ channel: "chat", message: text });
      hideTyping();
      addMessage("bot", formatResult(res), res.status === "error", true);
      inFlight = false;
      send.disabled = false;
      input.focus();
    }

    form.addEventListener("submit", function (ev) { ev.preventDefault(); submit(); });
    input.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
        ev.preventDefault();
        submit();
      }
    });

    function setOpen(open) {
      panel.hidden = !open;
      fab.setAttribute("aria-expanded", open ? "true" : "false");
      fab.classList.toggle("is-open", open);
      if (open) { scrollDown(); input.focus(); }
    }
    fab.addEventListener("click", function () { setOpen(panel.hidden); });
    close.addEventListener("click", function () { setOpen(false); fab.focus(); });
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" && !panel.hidden) setOpen(false);
    });
    document.addEventListener("click", function (ev) {
      var t = ev.target.closest ? ev.target.closest("[data-open-chat]") : null;
      if (t) { ev.preventDefault(); setOpen(true); }
    });

    if (log.length === 0) {
      addMessage("bot", "Здравствуйте! Я помощник ТооТех. Спросите про товары, наличие, доставку, возврат или гарантию.", false, false);
    } else {
      log.forEach(function (e) { addMessage(e.role, e.text, e.error, false); });
    }
  }

  document.addEventListener("DOMContentLoaded", buildWidget); // scripts are deferred
})(globalThis);
