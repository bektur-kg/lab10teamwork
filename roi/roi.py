"""ROI of the TooTech support agent (Section 4). One script = one source of every number.

Run:  python3 roi/roi.py            -> prints all tables (Markdown) used in docs/roi_section4.md
      python3 roi/roi.py --check    -> only reproduces the worked example from company/internal/company.md

Formulas (assignment, section 4.2):
  time saved (min/month) = N*t1 - N*p*t2 - queue overhead
  savings (som/month)    = time saved (h) * operator rate
  net benefit            = savings - monthly costs - error costs
  payback (months)       = one-off costs / net benefit
  ROI for a year (%)     = (net benefit * 12 - one-off costs) / one-off costs * 100
Every input below says where it comes from: [measured], [company.md] (assumption written down by
the company profile) or [assumption] (ours, explained in the report).
"""
import sys
from dataclasses import dataclass, replace

USD = 87  # som per USD [company.md]

# Monthly volume by message type and manual handling time t1 (min) [company.md, section 3].
# Replace t1 with the team's own timings (docs/roi_timing_sheet.md) once they are measured.
TYPES = {
    #  type              N_i   t1_i
    'question_product': (420, 4.0),
    'question_policy':  (330, 3.0),
    'complaint':        (270, 12.0),
    'review_positive':  (160, 1.5),
    'review_negative':  (90, 5.0),
    'other':            (230, 2.5),
}

# Share of each type that the agent sends to a person [measured]: dev set (33) + holdout after the
# defenses (17), route was correct in 50 of 50, so these equal the route rules applied to real text.
MANUAL_SHARE = {
    'question_product': 0 / 8,
    'question_policy':  0 / 12,
    'complaint':        17 / 17,
    'review_positive':  1 / 4,
    'review_negative':  3 / 5,
    'other':            2 / 4,
}


@dataclass(frozen=True)
class Inputs:
    scale: float = 1.0            # 1.0 = 1 500 messages/month; 0.5 = half the volume
    p: float | None = None        # None = weighted from MANUAL_SHARE by the real type mix
    t2: float = 5.0               # min to check a queued message with the agent's draft [company.md]
    queue_min_day: float = 15.0   # daily look through the queue [company.md]
    work_days: int = 26           # Mon-Sat [company.md / contacts.md]
    rate_operator: float = 200.0  # som/h incl. employer taxes [company.md]
    rate_dev: float = 500.0       # som/h [company.md]
    dev_hours: float = 40.0       # one-off implementation [company.md]
    hosting: float = 1500.0       # som/month, small VPS for n8n + Postgres [company.md]
    support_hours: float = 4.0    # prompt and test upkeep per month [company.md]
    # LLM: Groq openai/gpt-oss-120b paid tier, the higher of the published prices (USD per 1M tokens).
    llm_fixed_per_msg: float | None = None  # som/message; set to reproduce company.md (0.5)
    tokens_in: int = 3000         # [measured] prompt ≈ 2 800-3 200 tokens in Groq replies
    tokens_out: int = 600         # [measured] reply + reasoning ≈ 500-600 tokens
    price_in: float = 0.33
    price_out: float = 0.71
    # Errors, split by what they cost.
    e_label: float = 2 / 17       # [measured] holdout after defenses: wrong type/reason on a message
                                  # that went to a person anyway; the operator fixes the label
    cost_label: float = 1.5 / 60 * 200  # 1.5 min of an operator = 5 som [assumption]
    e_auto: float = 0.02          # wrong automatic answer reaching a customer: 0 of 27 in tests,
                                  # 2% of all messages is our planning assumption [assumption]
    cost_auto: float = 60.0       # som per wrong answer [company.md]
    e_single: float | None = None # company.md style: one error rate at cost_auto (for --check)


def weighted_p() -> float:
    total = sum(n for n, _ in TYPES.values())
    return sum(TYPES[t][0] * MANUAL_SHARE[t] for t in TYPES) / total


def compute(i: Inputs) -> dict:
    N = sum(n for n, _ in TYPES.values()) * i.scale
    manual_min = sum(n * t1 for n, t1 in TYPES.values()) * i.scale
    p = weighted_p() if i.p is None else i.p
    review_min = N * p * i.t2
    queue_min = i.queue_min_day * i.work_days
    saved_min = manual_min - review_min - queue_min
    savings = saved_min / 60 * i.rate_operator
    if i.llm_fixed_per_msg is not None:
        llm = N * i.llm_fixed_per_msg
    else:
        llm = N * (i.tokens_in * i.price_in + i.tokens_out * i.price_out) / 1e6 * USD
    monthly = llm + i.hosting + i.support_hours * i.rate_dev
    if i.e_single is not None:
        errors = i.e_single * N * i.cost_auto
    else:
        errors = i.e_label * N * i.cost_label + i.e_auto * N * i.cost_auto
    net = savings - monthly - errors
    one_off = i.dev_hours * i.rate_dev
    payback = one_off / net if net > 0 else float('inf')
    roi = (net * 12 - one_off) / one_off * 100
    return dict(N=N, p=p, manual_h=manual_min / 60, review_h=review_min / 60, queue_h=queue_min / 60,
                saved_h=saved_min / 60, savings=savings, llm=llm, monthly=monthly, errors=errors,
                net=net, one_off=one_off, payback=payback, roi=roi)


def fmt(x: float, d: int = 0) -> str:
    if x == float('inf'):
        return 'не окупается'
    s = f'{x:,.{d}f}'.replace(',', ' ')
    return s.replace('.', ',')


def check_company_example() -> None:
    """company.md section 5: p=0.30, LLM 0.5 som/message, one error rate 5% at 60 som -> ≈282%, 3.1 months."""
    r = compute(Inputs(p=0.30, llm_fixed_per_msg=0.5, e_single=0.05))
    assert abs(r['net'] - 6367) < 1, r['net']
    assert abs(r['payback'] - 3.14) < 0.01, r['payback']
    assert abs(r['roi'] - 282) < 1, r['roi']
    print(f"company.md example reproduced: net {fmt(r['net'])} som/month, payback {fmt(r['payback'], 1)} months, ROI {fmt(r['roi'])}%")


def break_even(field: str, lo: float, hi: float, base: Inputs) -> float:
    """Value of one input at which net benefit = 0 (bisection; net is monotonic in these inputs)."""
    f = lambda v: compute(replace(base, **{field: v}))['net']
    for _ in range(100):
        mid = (lo + hi) / 2
        if (f(lo) > 0) == (f(mid) > 0):
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def main() -> None:
    check_company_example()
    if '--check' in sys.argv:
        return
    base = Inputs()
    r = compute(base)
    print('\n## Базовый расчёт\n')
    rows = [
        ('N, сообщений в месяц', fmt(r['N'])),
        ('p, доля в ручную очередь (взвешено по реальному составу)', fmt(r['p'] * 100, 1) + '%'),
        ('Вручную без агента, Σ Nᵢ·t₁ᵢ', fmt(r['manual_h'], 1) + ' ч'),
        ('Проверка очереди N·p·t₂', fmt(r['review_h'], 1) + ' ч'),
        ('Ежедневный разбор очереди', fmt(r['queue_h'], 1) + ' ч'),
        ('Экономия времени', fmt(r['saved_h'], 1) + ' ч/мес'),
        ('Экономия', fmt(r['savings']) + ' сом/мес'),
        ('LLM (Groq, платный тариф)', fmt(r['llm']) + ' сом/мес'),
        ('Ежемесячные затраты (LLM + хостинг + поддержка)', fmt(r['monthly']) + ' сом/мес'),
        ('Стоимость ошибок', fmt(r['errors']) + ' сом/мес'),
        ('Чистая выгода', fmt(r['net']) + ' сом/мес'),
        ('Разовые затраты', fmt(r['one_off']) + ' сом'),
        ('Срок окупаемости', fmt(r['payback'], 1) + ' мес'),
        ('ROI за год', fmt(r['roi']) + '%'),
    ]
    print('| Показатель | Значение |\n|---|---|')
    for k, v in rows:
        print(f'| {k} | {v} |')

    print('\n## Анализ чувствительности\n')
    scenarios = [
        ('Базовый', base),
        ('Объём вдвое меньше (N = 750)', replace(base, scale=0.5)),
        ('Ошибок вдвое больше', replace(base, e_label=base.e_label * 2, e_auto=base.e_auto * 2)),
        ('p как в тестах без перевзвешивания (41%)', replace(base, p=0.41)),
        ('Ошибочных автоответов 7,5% (верхняя граница по тестам)', replace(base, e_auto=0.075)),
        ('Разработка 80 ч вместо 40', replace(base, dev_hours=80)),
        ('Плохой сценарий: N = 750 и ошибок вдвое больше', replace(base, scale=0.5, e_label=base.e_label * 2, e_auto=base.e_auto * 2)),
    ]
    print('| Сценарий | Экономия, сом/мес | Затраты + ошибки, сом/мес | Чистая выгода, сом/мес | Окупаемость, мес | ROI за год |')
    print('|---|---|---|---|---|---|')
    for name, s in scenarios:
        x = compute(s)
        print(f"| {name} | {fmt(x['savings'])} | {fmt(x['monthly'] + x['errors'])} | {fmt(x['net'])} | {fmt(x['payback'], 1)} | {fmt(x['roi'])}% |")

    n_be = break_even('scale', 0.01, 1.0, base) * r['N']
    e_be = break_even('e_auto', 0.0, 1.0, base)
    p_be = break_even('p', 0.0, 1.0, base)
    print('\n## Точки безубыточности (чистая выгода = 0)\n')
    print(f"- Объём: N ≈ {fmt(n_be)} сообщений в месяц.")
    print(f"- Доля ошибочных автоответов клиенту: ≈ {fmt(e_be * 100, 1)}% от всех сообщений.")
    print(f"- Доля ручной очереди: p ≈ {fmt(p_be * 100)}%.")
    print(f"\nLLM на бесплатном тарифе: {fmt(r['N'] / base.work_days)} сообщений в рабочий день × "
          f"{fmt(base.tokens_in + base.tokens_out)} токенов ≈ {fmt(r['N'] / base.work_days * (base.tokens_in + base.tokens_out))} "
          "токенов в день, это больше дневного лимита бесплатного тарифа (200 000), поэтому в расчёте платный тариф.")


if __name__ == '__main__':
    main()
