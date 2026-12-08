// Minimal, safe Markdown renderer for the policy pages.
// Supports: #/##/### headings, paragraphs, -/* and numbered lists, **bold**,
// [text](url) links. All input is HTML-escaped first; only http, https,
// mailto and relative URLs are allowed in links (anything else is shown as
// literal text).
(function (root) {
  "use strict";

  function esc(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // url is already HTML-escaped. Returns true when it is safe to use as href.
  function isSafeUrl(url) {
    // Browsers ignore tabs/newlines/control chars inside schemes ("java\tscript:").
    var u = url.replace(/[\u0000- \u007f-\u009f]/g, "");
    if (u === "") return false;
    var scheme = /^([a-zA-Z][a-zA-Z0-9+.\-]*):/.exec(u);
    if (scheme) return /^(https?|mailto)$/i.test(scheme[1]);
    // Protocol-relative (//host) is not "relative to this site": reject.
    if (u.indexOf("//") === 0 || u.indexOf("\\") !== -1) return false;
    return true; // /path, ./x, ../x, ?q, #hash, page.html
  }

  function bold(s) {
    return s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  }

  // Input must already be escaped.
  function inline(s) {
    var out = "";
    var last = 0;
    var re = /\[([^\]]+)\]\(([^)\s]+)\)/g;
    var m;
    while ((m = re.exec(s)) !== null) {
      out += bold(s.slice(last, m.index));
      if (isSafeUrl(m[2])) {
        var external = /^(https?:|mailto:)/i.test(m[2]);
        out +=
          '<a href="' + m[2] + '"' +
          (external ? ' target="_blank" rel="noopener noreferrer"' : "") +
          ">" + bold(m[1]) + "</a>";
      } else {
        out += bold(m[0]); // blocked link: literal, escaped text
      }
      last = m.index + m[0].length;
    }
    return out + bold(s.slice(last));
  }

  function renderMarkdown(text) {
    var lines = esc(text == null ? "" : text).replace(/\r\n?/g, "\n").split("\n");
    var html = [];
    var para = [];
    var list = null; // "ul" | "ol"

    function flushPara() {
      if (para.length) html.push("<p>" + inline(para.join(" ")) + "</p>");
      para = [];
    }
    function closeList() {
      if (list) html.push("</" + list + ">");
      list = null;
    }

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var m;
      if (/^\s*$/.test(line)) {
        flushPara();
        closeList();
      } else if ((m = /^(#{1,3})\s+(.*?)\s*$/.exec(line))) {
        flushPara();
        closeList();
        var n = m[1].length;
        html.push("<h" + n + ">" + inline(m[2]) + "</h" + n + ">");
      } else if ((m = /^\s*[-*]\s+(.*)$/.exec(line))) {
        flushPara();
        if (list !== "ul") { closeList(); html.push("<ul>"); list = "ul"; }
        html.push("<li>" + inline(m[1]) + "</li>");
      } else if ((m = /^\s*\d+[.)]\s+(.*)$/.exec(line))) {
        flushPara();
        if (list !== "ol") { closeList(); html.push("<ol>"); list = "ol"; }
        html.push("<li>" + inline(m[1]) + "</li>");
      } else {
        closeList();
        para.push(line.trim());
      }
    }
    flushPara();
    closeList();
    return html.join("\n");
  }

  root.renderMarkdown = renderMarkdown;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { renderMarkdown: renderMarkdown };
  }
})(globalThis);
