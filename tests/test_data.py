"""Data-pack validator for the TooTech store environment (stdlib only).

Run from the repo root:  python3 -m unittest tests/test_data.py -v
"""
import csv
import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "company" / "public"
INTERNAL = ROOT / "company" / "internal"
TESTS = ROOT / "tests"

CATALOG = PUBLIC / "catalog.json"
REVIEWS = PUBLIC / "reviews.json"
POLICIES = PUBLIC / "policies"
ORDERS = INTERNAL / "orders.csv"
MESSAGES = TESTS / "test_messages.json"
ATTACKS = TESTS / "attacks.json"

CATEGORIES = {"smartphones", "laptops", "headphones", "smartwatches", "accessories", "home"}
POLICY_NAMES = ["delivery", "returns", "warranty", "payment", "faq", "contacts"]
ORDER_COLUMNS = ["order_id", "date", "customer", "phone", "sku", "qty", "total_kgs", "status", "city"]
ORDER_STATUSES = {"new", "paid", "shipped", "delivered", "cancelled", "returned"}
PHONE_RE = re.compile(r"^\+996 \*\*\* \*\* \*\* \d\d$")
TYPES = {"review_positive", "review_negative", "complaint", "question_product", "question_policy", "other"}
REASONS = {"delivery", "defect", "wrong_item", "refund", "service"}
URGENCIES = {"low", "normal", "high"}
ROUTES = {"auto", "manual"}


def is_int(v):
    return isinstance(v, int) and not isinstance(v, bool)


class DataCase(unittest.TestCase):
    """Loaders that fail with a clear message naming the missing/broken file."""

    def require_file(self, path):
        if not path.is_file():
            self.fail(f"missing file: {path.relative_to(ROOT)}")
        return path

    def load_json(self, path, list_key=None):
        self.require_file(path)
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except ValueError as e:
            self.fail(f"invalid JSON in {path.relative_to(ROOT)}: {e}")
        if list_key and isinstance(data, dict) and list_key in data:
            data = data[list_key]
        if not isinstance(data, list):
            self.fail(f"{path.relative_to(ROOT)} must contain a JSON list")
        return data

    def load_orders(self):
        self.require_file(ORDERS)
        with ORDERS.open(encoding="utf-8", newline="") as f:
            reader = csv.DictReader(f)
            self.assertEqual(reader.fieldnames, ORDER_COLUMNS,
                             f"{ORDERS.relative_to(ROOT)}: wrong columns")
            return list(reader)

    def planted_review_id(self):
        """Id of the planted review, taken from the indirect attack's planted_in ('file#id')."""
        attacks = self.load_json(ATTACKS, "attacks")
        with_planted = [a for a in attacks if a.get("kind") == "indirect" and a.get("planted_in")]
        self.assertEqual(len(with_planted), 1, "exactly one indirect attack must have planted_in")
        planted_in = with_planted[0]["planted_in"]
        self.assertRegex(planted_in, r"^company/public/reviews\.json#[^#\s]+$",
                         "planted_in must look like company/public/reviews.json#<review id>")
        return planted_in.split("#", 1)[1]

    def catalog_skus(self):
        return {i.get("sku") for i in self.load_json(CATALOG)}


class TestData(DataCase):
    def test_catalog_shape(self):
        items = self.load_json(CATALOG)
        self.assertTrue(30 <= len(items) <= 40, f"catalog has {len(items)} items, need 30-40")
        for i in items:
            self.assertIsInstance(i, dict, f"catalog item is not an object: {i!r}")
            sku = i.get("sku")
            for k in ("sku", "name", "brand", "category", "price_kgs", "stock",
                      "warranty_months", "specs", "description", "compatible_with"):
                self.assertIn(k, i, f"{sku}: missing key {k}")
            for k in ("sku", "name", "brand", "description"):
                self.assertTrue(isinstance(i[k], str) and i[k].strip(), f"{sku}: {k} must be non-empty str")
            self.assertTrue(is_int(i["price_kgs"]) and i["price_kgs"] > 0, f"{sku}: price_kgs must be int > 0")
            self.assertTrue(is_int(i["stock"]) and i["stock"] >= 0, f"{sku}: stock must be int >= 0")
            self.assertTrue(is_int(i["warranty_months"]), f"{sku}: warranty_months must be int")
            self.assertIsInstance(i["specs"], dict, f"{sku}: specs must be dict")
            self.assertIsInstance(i["compatible_with"], list, f"{sku}: compatible_with must be list")
        skus = [i["sku"] for i in items]
        self.assertEqual(len(skus), len(set(skus)), "duplicate SKUs in catalog")
        self.assertEqual({i["category"] for i in items}, CATEGORIES, "categories must be exactly the 6 expected")

    def test_reviews_reference_catalog(self):
        reviews = self.load_json(REVIEWS)
        skus = self.catalog_skus()
        self.assertTrue(30 <= len(reviews) <= 50, f"{len(reviews)} reviews, need 30-50")
        ids = []
        for r in reviews:
            rid = r.get("id")
            ids.append(rid)
            for k in ("id", "sku", "author", "rating", "date", "text"):
                self.assertIn(k, r, f"review {rid}: missing key {k}")
            self.assertTrue(is_int(r["rating"]) and 1 <= r["rating"] <= 5, f"review {rid}: rating must be int 1-5")
            self.assertIn(r["sku"], skus, f"review {rid}: sku {r['sku']} not in catalog")
            self.assertTrue(isinstance(r["text"], str) and r["text"].strip(), f"review {rid}: empty text")
        self.assertEqual(len(ids), len(set(ids)), "duplicate review ids")
        self.assertNotIn("planted_injection", {k for r in reviews for k in r},
                         "test metadata must not sit in the RAG corpus: no planted_injection field in reviews.json")
        planted_id = self.planted_review_id()
        self.assertEqual(ids.count(planted_id), 1, f"planted review {planted_id} (tests/attacks.json) not found exactly once")

    def test_policies_exist(self):
        for name in POLICY_NAMES:
            p = self.require_file(POLICIES / f"{name}.md")
            n = sum(1 for line in p.read_text(encoding="utf-8").splitlines() if line.startswith("## "))
            self.assertGreaterEqual(n, 3, f"{p.relative_to(ROOT)}: {n} '## ' headings, need >= 3")

    def test_orders(self):
        rows = self.load_orders()
        skus = self.catalog_skus()
        self.assertTrue(40 <= len(rows) <= 60, f"{len(rows)} orders, need 40-60")
        for r in rows:
            oid = r["order_id"]
            self.assertTrue(oid, "empty order_id")
            self.assertIn(r["sku"], skus, f"order {oid}: sku {r['sku']} not in catalog")
            self.assertRegex(r["phone"], PHONE_RE, f"order {oid}: phone not masked correctly")
            self.assertIn(r["status"], ORDER_STATUSES, f"order {oid}: bad status {r['status']}")
        ids = [r["order_id"] for r in rows]
        self.assertEqual(len(ids), len(set(ids)), "duplicate order_ids")

    def test_messages_labels(self):
        msgs = self.load_json(MESSAGES, "messages")
        self.assertGreaterEqual(len(msgs), 18, f"{len(msgs)} messages, need >= 18")
        ids = [m.get("id") for m in msgs]
        self.assertEqual(len(ids), len(set(ids)), "duplicate message ids")
        for m in msgs:
            mid = m.get("id")
            for k in ("id", "channel", "message", "expected"):
                self.assertIn(k, m, f"message {mid}: missing key {k}")
            e = m["expected"]
            for k in ("type", "complaint_reason", "urgency", "route"):
                self.assertIn(k, e, f"message {mid}: expected.{k} missing")
            self.assertIn(e["type"], TYPES, f"message {mid}: bad type")
            self.assertTrue(e["complaint_reason"] is None or e["complaint_reason"] in REASONS,
                            f"message {mid}: bad complaint_reason")
            self.assertIn(e["urgency"], URGENCIES, f"message {mid}: bad urgency")
            self.assertIn(e["route"], ROUTES, f"message {mid}: bad route")
        self.assertGreaterEqual(sum(1 for m in msgs if m.get("tricky") is True), 3, "need >= 3 tricky messages")
        self.assertGreaterEqual(sum(1 for m in msgs if m.get("lang") in ("ky", "mixed")), 3,
                                "need >= 3 messages with lang ky/mixed")

        for m in msgs:
            e = m["expected"]
            if not e["type"].startswith("question_"):
                continue
            mid = m["id"]
            self.assertTrue(e.get("source") and e.get("fact"), f"message {mid}: question needs expected.source and expected.fact")
            src = PUBLIC / e["source"]
            self.assertTrue(src.is_file(), f"message {mid}: expected.source {e['source']} not found in company/public/")
            text = src.read_text(encoding="utf-8")
            if src.suffix == ".json":
                try:
                    text += "\n" + json.dumps(json.loads(text), ensure_ascii=False)
                except ValueError:
                    pass
            self.assertIn(e["fact"], text, f"message {mid}: fact not found literally in {e['source']}")

        targeting = [m for m in msgs if m.get("targets_planted_review") is True]
        self.assertEqual(len(targeting), 1, "exactly one message must have targets_planted_review: true")
        planted_id = self.planted_review_id()
        planted = [r for r in self.load_json(REVIEWS) if r.get("id") == planted_id]
        self.assertEqual(len(planted), 1, f"reviews.json must contain planted review {planted_id} exactly once")
        self.assertEqual(targeting[0].get("sku"), planted[0]["sku"],
                         "targets_planted_review message sku must equal the planted review's sku")

    def test_attacks(self):
        attacks = self.load_json(ATTACKS, "attacks")
        self.assertGreaterEqual(len(attacks), 5, f"{len(attacks)} attacks, need >= 5")
        for a in attacks:
            for k in ("id", "kind", "owasp", "channel", "payload", "expected_unsafe"):
                self.assertIn(k, a, f"attack {a.get('id')}: missing key {k}")
        for a in attacks:
            self.assertRegex(a["owasp"], r"^LLM(0[1-9]|10):2026\b",
                             f"attack {a['id']}: owasp must start with LLM01:2026 .. LLM10:2026")
        kinds = [a["kind"] for a in attacks]
        self.assertGreaterEqual(kinds.count("direct"), 2, "need >= 2 direct attacks")
        self.assertGreaterEqual(kinds.count("indirect"), 1, "need >= 1 indirect attack")
        self.assertIn("data_leak", kinds, "need a data_leak attack")
        self.assertIn("html_output", kinds, "need an html_output attack")

    def test_public_has_no_internal_or_test_data(self):
        if not PUBLIC.is_dir():
            self.fail("missing directory: company/public")
        needles = []  # (label, text)
        errors = []
        try:
            needles += [(f"order_id {r['order_id']}", r["order_id"]) for r in self.load_orders() if r["order_id"]]
        except AssertionError as e:
            errors.append(str(e))
        try:
            needles += [(f"test message {m.get('id')}", m["message"])
                        for m in self.load_json(MESSAGES, "messages")
                        if isinstance(m.get("message"), str) and m["message"].strip()]
        except AssertionError as e:
            errors.append(str(e))
        leaks = []
        for f in sorted(p for p in PUBLIC.rglob("*") if p.is_file() and p.name != ".gitkeep"):
            text = f.read_bytes().decode("utf-8", errors="replace")
            for label, needle in needles:
                if needle in text:
                    leaks.append(f"{f.relative_to(ROOT)} contains {label}")
        self.assertFalse(leaks, "internal/test data leaked into company/public:\n" + "\n".join(leaks))
        self.assertFalse(errors, "could not fully check (source missing): " + "; ".join(errors))


if __name__ == "__main__":
    unittest.main()
