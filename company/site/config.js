// Site configuration. Loaded before every other script on every page.
window.TOOTECH_CONFIG = {
  apiUrl: "/api/support",
  // false (safe): bot replies are shown as plain text (textContent).
  // true: replies are inserted as HTML. This is INTENTIONALLY VULNERABLE and
  // exists only for the security demo (output-handling attack, before defenses).
  renderHtml: false,
  timeoutMs: 45000,
};
