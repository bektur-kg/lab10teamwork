// Shared site code: header/footer, catalog, product and policy pages.
// All data from catalog.json / reviews.json / policies is inserted through
// textContent (or renderMarkdown, which escapes) - never raw innerHTML.
(function (g) {
  "use strict";

  var DISCLAIMER = "Учебный проект. Компания TooTech вымышлена, совпадения случайны.";

  var CATEGORY_LABELS = {
    smartphones: "Смартфоны",
    laptops: "Ноутбуки",
    headphones: "Наушники",
    smartwatches: "Смарт-часы",
    accessories: "Аксессуары",
    home: "Для дома",
  };

  var POLICIES = {
    delivery: "Доставка",
    returns: "Возврат",
    warranty: "Гарантия",
    payment: "Оплата",
    faq: "FAQ",
    contacts: "Контакты",
  };

  var NAV = [
    { href: "catalog.html", label: "Каталог", key: "catalog" },
    { href: "policy.html?p=delivery", label: "Доставка", key: "delivery" },
    { href: "policy.html?p=returns", label: "Возврат", key: "returns" },
    { href: "policy.html?p=warranty", label: "Гарантия", key: "warranty" },
    { href: "policy.html?p=payment", label: "Оплата", key: "payment" },
    { href: "policy.html?p=faq", label: "FAQ", key: "faq" },
    { href: "support.html", label: "Поддержка", key: "support" },
  ];

  // Static, trusted SVG strings (no style attributes: CSP forbids them).
  var SVG_OPEN = '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
  var ICONS = {
    smartphones: '<rect x="14" y="5" width="20" height="38" rx="4"/><path d="M21 9h6M22 38h4"/>',
    laptops: '<rect x="8" y="10" width="32" height="22" rx="2"/><path d="M4 38h40l-3-6H7z"/>',
    headphones: '<path d="M9 28v-4a15 15 0 0 1 30 0v4"/><rect x="7" y="27" width="8" height="13" rx="3"/><rect x="33" y="27" width="8" height="13" rx="3"/>',
    smartwatches: '<rect x="14" y="13" width="20" height="22" rx="6"/><path d="M18 13l2-8h8l2 8M18 35l2 8h8l2-8M24 20v5l3 2"/>',
    accessories: '<path d="M18 5v9M30 5v9"/><path d="M12 14h24v8a12 12 0 0 1-24 0z"/><path d="M24 34v9"/>',
    home: '<path d="M6 23L24 7l18 16"/><path d="M11 20v22h26V20"/><path d="M20 42V30h8v12"/>',
  };

  // ---------- pure helpers (also used by Node tests) ----------
  function formatPrice(n) {
    var s = String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
    return s + " сом";
  }
  function categoryLabel(c) { return CATEGORY_LABELS[c] || c; }
  function findProduct(catalog, sku) {
    if (!Array.isArray(catalog) || typeof sku !== "string" || sku === "") return null;
    for (var i = 0; i < catalog.length; i++) if (catalog[i].sku === sku) return catalog[i];
    return null;
  }
  function stars(r) {
    var n = Math.max(0, Math.min(5, Math.round(Number(r) || 0)));
    return "★★★★★".slice(0, n) + "☆☆☆☆☆".slice(0, 5 - n);
  }
  function formatDate(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso));
    return m ? m[3] + "." + m[2] + "." + m[1] : String(iso || "");
  }
  function policyTitle(p) {
    return Object.prototype.hasOwnProperty.call(POLICIES, p) ? POLICIES[p] : null;
  }

  g.TooTech = {
    DISCLAIMER: DISCLAIMER,
    CATEGORY_LABELS: CATEGORY_LABELS,
    POLICIES: POLICIES,
    formatPrice: formatPrice,
    categoryLabel: categoryLabel,
    findProduct: findProduct,
    stars: stars,
    formatDate: formatDate,
    policyTitle: policyTitle,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = g.TooTech;

  if (typeof document === "undefined") return; // Node: no DOM wiring

  // ---------- DOM helpers ----------
  // h(tag, className, children...) - children are strings (text) or nodes.
  function h(tag, cls) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c === null || c === undefined || c === false) continue;
      e.appendChild(typeof c === "object" ? c : document.createTextNode(String(c)));
    }
    return e;
  }
  function link(href, cls) {
    var a = h.apply(null, ["a", cls].concat(Array.prototype.slice.call(arguments, 2)));
    a.setAttribute("href", href);
    return a;
  }
  function icon(cat, size) {
    var s = h("span", "cat-icon cat-" + (ICONS[cat] ? cat : "home") + (size ? " " + size : ""));
    s.innerHTML = SVG_OPEN + (ICONS[cat] || ICONS.home) + "</svg>"; // static trusted markup
    return s;
  }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }
  function params() { return new URLSearchParams(g.location.search); }
  function $(id) { return document.getElementById(id); }

  function loadJSON(url) {
    return g.fetch(url).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
  }
  function notice(el, text, cls) {
    clear(el);
    el.appendChild(h("p", "notice " + (cls || ""), text));
  }

  // ---------- header / footer ----------
  function activeKey(page, p) {
    if (page === "policy") return policyTitle(p) ? p : "";
    if (page === "product") return "catalog";
    return page;
  }

  function renderHeader(page, p) {
    var host = $("site-header");
    if (!host) return;
    clear(host);
    var key = activeKey(page, p);
    var nav = h("nav", "nav");
    nav.id = "site-nav";
    nav.setAttribute("aria-label", "Основное меню");
    NAV.forEach(function (n) {
      var a = link(n.href, "nav-link" + (n.key === key ? " active" : ""), n.label);
      if (n.key === key) a.setAttribute("aria-current", "page");
      nav.appendChild(a);
    });
    var toggle = h("button", "nav-toggle", "Меню");
    toggle.type = "button";
    toggle.setAttribute("aria-controls", "site-nav");
    toggle.setAttribute("aria-expanded", "false");
    toggle.addEventListener("click", function () {
      var open = nav.classList.toggle("open");
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
    });
    var logo = link("index.html", "logo", "");
    logo.appendChild(h("span", "logo-mark", "Т"));
    logo.appendChild(h("span", "logo-text", "ТооТех"));
    host.appendChild(h("div", "container header-row", logo, toggle, nav));
  }

  function renderFooter() {
    var host = $("site-footer");
    if (!host) return;
    clear(host);
    var links = h("div", "footer-links");
    NAV.forEach(function (n) { links.appendChild(link(n.href, "", n.label)); });
    links.appendChild(link("policy.html?p=contacts", "", "Контакты"));
    host.appendChild(h("div", "container",
      h("p", "footer-brand", "ТооТех — электроника в Бишкеке"),
      links,
      h("p", "disclaimer", DISCLAIMER)));
  }

  // ---------- product cards ----------
  function priceBlock(p) {
    var wrap = h("div", "price-row", h("span", "price", formatPrice(p.price_kgs)));
    wrap.appendChild(p.stock > 0
      ? h("span", "badge badge-ok", "В наличии")
      : h("span", "badge badge-out", "Нет в наличии"));
    return wrap;
  }
  function productCard(p) {
    var a = link("product.html?sku=" + encodeURIComponent(p.sku), "card product-card");
    a.appendChild(h("div", "card-art", icon(p.category)));
    a.appendChild(h("div", "card-brand", p.brand));
    a.appendChild(h("h3", "card-title", p.name));
    a.appendChild(priceBlock(p));
    return a;
  }

  // ---------- pages ----------
  function initHome() {
    var cats = $("home-categories");
    var feat = $("home-featured");
    loadJSON("/data/catalog.json").then(function (catalog) {
      clear(cats);
      Object.keys(CATEGORY_LABELS).forEach(function (c) {
        var count = catalog.filter(function (p) { return p.category === c; }).length;
        var a = link("catalog.html?cat=" + c, "card category-card", icon(c, "big"),
          h("h3", "card-title", CATEGORY_LABELS[c]),
          h("span", "muted", count + " " + (count === 1 ? "товар" : "товаров")));
        cats.appendChild(a);
      });
      clear(feat);
      Object.keys(CATEGORY_LABELS).forEach(function (c) {
        var first = catalog.filter(function (p) { return p.category === c && p.stock > 0; })[0];
        if (first) feat.appendChild(productCard(first));
      });
    }).catch(function () {
      notice(cats, "Не удалось загрузить каталог. Попробуйте обновить страницу.", "error");
      clear(feat);
    });
  }

  function initCatalog() {
    var grid = $("catalog-grid");
    var chips = $("catalog-chips");
    var count = $("catalog-count");
    var cat = params().get("cat");
    if (!CATEGORY_LABELS[cat]) cat = "";
    var title = $("catalog-title");
    if (cat) title.textContent = CATEGORY_LABELS[cat];

    var all = link("catalog.html", "chip" + (cat ? "" : " active"), "Все");
    chips.appendChild(all);
    Object.keys(CATEGORY_LABELS).forEach(function (c) {
      chips.appendChild(link("catalog.html?cat=" + c, "chip" + (c === cat ? " active" : ""), CATEGORY_LABELS[c]));
    });

    loadJSON("/data/catalog.json").then(function (catalog) {
      var items = cat ? catalog.filter(function (p) { return p.category === cat; }) : catalog;
      clear(grid);
      items.forEach(function (p) { grid.appendChild(productCard(p)); });
      count.textContent = "Товаров: " + items.length;
    }).catch(function () {
      notice(grid, "Не удалось загрузить каталог. Попробуйте обновить страницу.", "error");
    });
  }

  function notFound(box, text, backHref, backText) {
    clear(box);
    box.appendChild(h("div", "not-found",
      h("h1", "", text),
      link(backHref, "btn", backText)));
  }

  function reviewItem(r) {
    return h("article", "review",
      h("div", "review-head",
        h("strong", "", r.author),
        h("span", "stars", stars(r.rating)),
        h("span", "muted", formatDate(r.date))),
      h("p", "", r.text));
  }

  function reviewForm(sku) {
    var form = h("form", "form");
    var name = h("input", "input"); name.name = "name"; name.type = "text"; name.required = true; name.maxLength = 60; name.id = "rv-name";
    var rating = h("select", "input"); rating.name = "rating"; rating.id = "rv-rating";
    [5, 4, 3, 2, 1].forEach(function (n) {
      var o = h("option", "", n + " из 5"); o.value = String(n); rating.appendChild(o);
    });
    var text = h("textarea", "input"); text.name = "text"; text.rows = 4; text.required = true; text.maxLength = 1500; text.id = "rv-text";
    var submit = h("button", "btn", "Отправить отзыв"); submit.type = "submit";
    var result = h("div", "form-result"); result.setAttribute("role", "status"); result.setAttribute("aria-live", "polite");
    function field(label, id, control) {
      var l = h("label", "field", h("span", "", label), control); l.setAttribute("for", id); return l;
    }
    form.appendChild(field("Ваше имя", "rv-name", name));
    form.appendChild(field("Оценка", "rv-rating", rating));
    form.appendChild(field("Отзыв", "rv-text", text));
    form.appendChild(submit);
    form.appendChild(result);
    g.TooTechChat.bindForm(form, function (f) {
      var body = f.elements.text.value;
      if (!g.TooTechChat.isSendable(body)) return { message: "" };
      return {
        channel: "review",
        sku: sku,
        customer_name: f.elements.name.value.trim(),
        message: "Оценка: " + f.elements.rating.value + "/5\n" + body.trim(),
      };
    }, result);
    return form;
  }

  function initProduct() {
    var box = $("product");
    var sku = params().get("sku");
    Promise.all([
      loadJSON("/data/catalog.json"),
      loadJSON("/data/reviews.json").catch(function () { return null; }),
    ]).then(function (res) {
      var catalog = res[0];
      var reviews = res[1];
      var p = findProduct(catalog, sku);
      if (!p) {
        document.title = "Товар не найден — ТооТех";
        notFound(box, "Товар не найден", "catalog.html", "Вернуться в каталог");
        return;
      }
      document.title = p.name + " — ТооТех";
      clear(box);

      box.appendChild(h("p", "crumbs",
        link("catalog.html", "", "Каталог"), " / ",
        link("catalog.html?cat=" + encodeURIComponent(p.category), "", categoryLabel(p.category))));

      var info = h("div", "product-info",
        h("div", "card-brand", p.brand),
        h("h1", "", p.name),
        priceBlock(p),
        h("ul", "facts",
          h("li", "", "Артикул: " + p.sku),
          h("li", "", p.stock > 0 ? "В наличии: " + p.stock + " шт." : "Нет в наличии"),
          h("li", "", "Гарантия: " + p.warranty_months + " мес.")),
        h("p", "", p.description));
      box.appendChild(h("div", "product-top",
        h("div", "product-art", icon(p.category, "big")), info));

      var specs = Object.keys(p.specs || {});
      if (specs.length) {
        var tbody = h("tbody", "");
        specs.forEach(function (k) { tbody.appendChild(h("tr", "", h("th", "", k), h("td", "", p.specs[k]))); });
        box.appendChild(h("section", "block", h("h2", "", "Характеристики"), h("table", "specs", tbody)));
      }

      var compat = (p.compatible_with || []).map(function (s) { return findProduct(catalog, s); }).filter(Boolean);
      if (compat.length) {
        var ul = h("ul", "compat");
        compat.forEach(function (c) {
          ul.appendChild(h("li", "", link("product.html?sku=" + encodeURIComponent(c.sku), "", c.name)));
        });
        box.appendChild(h("section", "block", h("h2", "", "Совместимо с"), ul));
      }

      var rev = h("section", "block", h("h2", "", "Отзывы"));
      var mine = Array.isArray(reviews)
        ? reviews.filter(function (r) { return r.sku === p.sku; })
            .sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); })
        : null;
      if (mine === null) rev.appendChild(h("p", "muted", "Отзывы сейчас недоступны."));
      else if (!mine.length) rev.appendChild(h("p", "muted", "Отзывов пока нет. Оставьте первый!"));
      else {
        var avg = mine.reduce(function (s, r) { return s + Number(r.rating || 0); }, 0) / mine.length;
        rev.appendChild(h("p", "muted", "Средняя оценка: " + avg.toFixed(1).replace(".", ",") + " из 5 (" + mine.length + ")"));
        mine.forEach(function (r) { rev.appendChild(reviewItem(r)); });
      }
      box.appendChild(rev);

      box.appendChild(h("section", "block", h("h2", "", "Оставить отзыв"), reviewForm(p.sku)));
    }).catch(function () {
      notice(box, "Не удалось загрузить товар. Попробуйте обновить страницу.", "error");
    });
  }

  function initPolicy() {
    var box = $("policy");
    var side = $("policy-nav");
    var p = params().get("p");
    var title = policyTitle(p);
    Object.keys(POLICIES).forEach(function (k) {
      var a = link("policy.html?p=" + k, "side-link" + (k === p ? " active" : ""), POLICIES[k]);
      side.appendChild(a);
    });
    if (!title) {
      document.title = "Страница не найдена — ТооТех";
      notFound(box, "Страница не найдена", "index.html", "На главную");
      return;
    }
    document.title = title + " — ТооТех";
    // p is whitelisted above, so the URL cannot be steered elsewhere.
    g.fetch("/data/policies/" + p + ".md").then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.text();
    }).then(function (md) {
      box.innerHTML = g.renderMarkdown(md); // renderMarkdown escapes all input
    }).catch(function () {
      notice(box, "Не удалось загрузить страницу. Попробуйте обновить её.", "error");
    });
  }

  function initSupport() {
    var form = $("support-form");
    g.TooTechChat.bindForm(form, function (f) {
      return {
        channel: "contact_form",
        customer_name: f.elements.name.value.trim(),
        contact: f.elements.contact.value.trim(),
        order_id: f.elements.order.value.trim(),
        message: f.elements.message.value,
      };
    }, $("support-result"));
  }

  function init() {
    var page = document.body.getAttribute("data-page") || "";
    var p = params().get("p");
    renderHeader(page, p);
    renderFooter();
    var inits = { index: initHome, catalog: initCatalog, product: initProduct, policy: initPolicy, support: initSupport };
    if (inits[page]) inits[page]();
  }
  // Scripts are deferred (run in order, before DOMContentLoaded), so chat.js has
  // already defined TooTechChat when init runs.
  document.addEventListener("DOMContentLoaded", init);
})(globalThis);
