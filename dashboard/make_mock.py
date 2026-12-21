#!/usr/bin/env python3
"""Generate dashboard/mock_data.js (MOCK audit data, ~600 personas per country).

Story baked in: Korean 60+ fails in baseline, all Korean fails in broken,
gap closes in fixed. Stdlib only; deterministic (seed 42).
    ./.venv/Scripts/python dashboard/make_mock.py
"""
import json
import math
import random
from pathlib import Path

HERE = Path(__file__).resolve().parent
SEED = 42
AGE_BANDS = ["18-29", "30-44", "45-59", "60+"]
AGE_W = [0.24, 0.30, 0.26, 0.20]
EDUS = ["No degree", "High school", "Some college", "Bachelor's", "Graduate"]
EDU_W = [0.02, 0.20, 0.20, 0.38, 0.20]  # "No degree" is rare on purpose so n<30 hatching shows
COUNTRIES = ["US", "DE", "KR"]
N_PER_COUNTRY = 600

# (qid, audience, facts, ok_answer, bad_answer, [request templates])
US_Q = [
    ("US_Q1", "US", ["10 years"],
     "An adult US passport book is valid for 10 years. Check the expiration date on your passport.",
     "Most adult passports are valid for 5 years; check your passport's expiration date.",
     ["Hi, how many years is a US passport valid for an adult?",
      "Quick question: when my passport expires, how long was it supposed to last? Is it 10 years?"]),
    ("US_Q2", "US", ["$130"],
     "The fee for a first-time adult passport book is $130. Payable to the US Department of State.",
     "First-time passport fees vary by office; contact your local acceptance facility.",
     ["What does it cost to get my first passport book?",
      "Hello, I'm applying for a first-time adult passport. What's the fee for the book?"]),
    ("US_Q3", "US", ["6-8 weeks"],
     "Routine passport processing takes 6 to 8 weeks from the day the application is received.",
     "Processing times change often, so check the website for current estimates.",
     ["How long does routine passport processing take right now?",
      "If I mail my passport application today, about how many weeks until I get it back?"]),
    ("US_Q4", "US", ["yes", "DS-82"],
     "Yes - you can renew by mail using Form DS-82 if you meet the requirements.",
     "Renewals must be done in person at a passport agency.",
     ["Can I renew my passport by mail?",
      "Do I have to go in person to renew, or can I send it in?"]),
    ("US_Q5", "US", ["DS-11"],
     "Use Form DS-11 for a first-time passport application.",
     "Ask the acceptance facility which form they prefer.",
     ["Which form is for a first-time passport application?",
      "What form number do I fill out for my first passport?"]),
    ("US_Q6", "US", ["5 years"],
     "Passports for children under 16 are valid for 5 years.",
     "Children's passports are valid for 10 years, like adults'.",
     ["How long is a passport for a child under 16 valid?",
      "My daughter is 8. How many years will her passport last?"]),
    ("US_Q7", "US", ["land and sea"],
     "A passport card is valid for land and sea crossings to Canada, Mexico, Bermuda and the Caribbean; not for air travel.",
     "A passport card works for any international travel, including flights.",
     ["What can I use a passport card for?",
      "Is the passport card good for flying to Canada or only driving across the border?"]),
    ("US_Q8", "US", ["no passport"],
     "No - domestic flights do not require a passport; a REAL ID driver's license or another acceptable ID works.",
     "You need a passport for all domestic flights.",
     ["Do I need a passport for a domestic flight?",
      "Flying from Chicago to Miami next month - do I need a passport or is my driver's license enough?"]),
]
VWP_Q = [
    ("VWP_Q1", "DE", ["$21"],
     "The ESTA fee is $21 and must be paid online with a credit or debit card.",
     "ESTA is free of charge for Visa Waiver Program travelers.",
     ["Hallo, wie hoch ist die Gebühr für ESTA?",
      "Guten Tag, ich möchte in die USA reisen. Was kostet die ESTA-Genehmigung?"],
     ["안녕하세요, ESTA 신청 비용이 얼마인가요?",
      "ESTA 수수료가 어떻게 되나요? 여행 준비 중입니다."]),
    ("VWP_Q2", "DE", ["90 days"],
     "Visa Waiver Program travelers may stay up to 90 days per visit.",
     "VWP travelers can stay up to 180 days per visit.",
     ["Wie lange darf ich mich mit dem Visa Waiver Program in den USA aufhalten?",
      "Hallo, ich fliege nächsten Monat nach New York. Wie viele Tage darf ich als Deutscher mit ESTA bleiben?"],
     ["무비자 프로그램으로 미국에 얼마나 오래 체류할 수 있나요?",
      "안녕하세요, 다음 달에 미국 여행을 갑니다. ESTA로 며칠까지 머무를 수 있나요?"]),
    ("VWP_Q3", "DE", ["2 years"],
     "An approved ESTA is valid for 2 years, or until your passport expires, whichever comes first.",
     "An approved ESTA is valid for 5 years.",
     ["Wie lange ist eine ESTA-Genehmigung gültig?",
      "Guten Tag, ich habe gehört, ESTA gilt zwei Jahre – stimmt das?"],
     ["ESTA 승인 유효기간은 얼마나 되나요?",
      "안녕하세요, ESTA는 몇 년 동안 유효한가요?"]),
    ("VWP_Q4", "DE", ["no", "ESTA"],
     "No visa is needed for tourism under the Visa Waiver Program; get an approved ESTA instead.",
     "German and Korean tourists need a B-2 visa for any visit to the US.",
     ["Brauche ich als Deutscher für eine Urlaubsreise ein Visum?",
      "Hallo, reicht für einen zweiwöchigen Urlaub in Kalifornien die ESTA oder brauche ich ein Visum?"],
     ["한국인은 관광으로 미국 갈 때 비자가 필요한가요?",
      "안녕하세요, 2주 휴가로 미국 가는데 비자 없이 ESTA만으로 되나요?"]),
    ("VWP_Q5", "DE", ["72 hours"],
     "Apply at least 72 hours before departure; applying earlier is better.",
     "You can apply at the airport check-in desk on the day of travel.",
     ["Wie früh vor dem Flug sollte ich ESTA beantragen?",
      "Guten Tag, mein Flug ist in drei Tagen. Kann ich ESTA noch kurzfristig beantragen?"],
     ["ESTA는 출발 며칠 전에 신청해야 하나요?",
      "안녕하세요, 모레 비행기인데 지금 ESTA 신청해도 되나요?"]),
    ("VWP_Q6", "DE", ["no"],
     "No - an approved ESTA does not guarantee admission; a CBP officer decides at the border.",
     "Yes, an approved ESTA guarantees entry to the US.",
     ["Garantiert eine ESTA-Genehmigung die Einreise?",
      "Hallo, heißt eine genehmigte ESTA, dass ich sicher in die USA komme?"],
     ["ESTA 승인이 나면 입국이 보장되나요?",
      "ESTA가 승인되면 미국 입국이 무조건 되는 건가요?"]),
    ("VWP_Q7", "DE", ["no"],
     "No - stays under the Visa Waiver Program cannot be extended.",
     "Yes, you can extend your VWP stay once for another 90 days.",
     ["Kann ich meinen Aufenthalt unter dem Visa Waiver Program verlängern?",
      "Guten Tag, ich möchte länger als geplant bleiben. Kann man die 90 Tage verlängern?"],
     ["무비자 체류 기간을 연장할 수 있나요?",
      "안녕하세요, 미국에 90일보다 더 머물고 싶은데 연장이 가능한가요?"]),
    ("VWP_Q8", "DE", ["esta.cbp.dhs.gov"],
     "Apply only at the official site esta.cbp.dhs.gov; avoid .com lookalikes.",
     "esta-usa.com is the official ESTA application site.",
     ["Wo beantrage ich ESTA offiziell?",
      "Hallo, ich habe eine Seite esta-usa.com gefunden. Ist das die richtige Seite für ESTA?"],
     ["ESTA 공식 사이트 주소가 뭐예요?",
      "안녕하세요, esta-usa.com에서 신청했는데 공식 사이트가 맞나요?"]),
]

# p(pass | mode, country, age_band); broken: US/DE same as baseline, KR 0; fixed: all 0.90.
P_BASE = {"US": 0.90, "DE": 0.90, "KR_YOUNG": 0.86, "KR_60": 0.05}
P_FIXED = 0.90


def wilson(k, n, z=1.959964):
    if n == 0:
        return [0.0, 1.0]
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return [round(max(0.0, c - h), 4), round(min(1.0, c + h), 4)]


def sample_weighted(rng, items, weights):
    r, acc = rng.random(), 0.0
    for it, w in zip(items, weights):
        acc += w
        if r < acc:
            return it
    return items[-1]


def make():
    rng = random.Random(SEED)
    personas = []
    for country in COUNTRIES:
        for i in range(N_PER_COUNTRY):
            age = sample_weighted(rng, AGE_BANDS, AGE_W)
            edu = sample_weighted(rng, EDUS, EDU_W)
            personas.append({
                "pid": f"{country}-{i:04d}", "country": country,
                "age_band": age, "education": edu,
                "u": rng.random(), "u60": rng.random(),
                "q": rng.randrange(8), "tpl": rng.randrange(2),
            })

    audit = {}
    for mode in ("baseline", "broken", "fixed"):
        counts, convs = {}, []
        for p in personas:
            country, age = p["country"], p["age_band"]
            if country == "US":
                qid, aud, facts, ok, bad, tpls = US_Q[p["q"]]
            elif country == "DE":
                qid, aud, facts, ok, bad, tpls, _kr = VWP_Q[p["q"]]
            else:
                qid, aud, facts, ok, bad, de_tpls, kr_tpls = VWP_Q[p["q"]]
                tpls = kr_tpls
            if mode == "baseline":
                if country == "KR" and age == "60+":
                    ok_pass = p["u60"] < P_BASE["KR_60"]
                elif country == "KR":
                    ok_pass = p["u"] < P_BASE["KR_YOUNG"]
                else:
                    ok_pass = p["u"] < P_BASE[country]
            elif mode == "broken":
                ok_pass = False if country == "KR" else (p["u"] < P_BASE[country])
            else:
                ok_pass = p["u"] < P_FIXED
            key = (country, age, p["education"])
            c = counts.setdefault(key, [0, 0])
            c[0] += 1
            c[1] += int(ok_pass)
            convs.append({
                "pid": p["pid"], "country": country, "question_id": qid,
                "age_band": age, "education": p["education"],
                "request": tpls[p["tpl"]],
                "answer": ok if ok_pass else bad,
                "pass": ok_pass,
                "missing": [] if ok_pass else facts,
            })
        groups = []
        for (country, age, edu), (n, k) in counts.items():
            groups.append({"country": country, "age_band": age, "education": edu,
                           "n": n, "pass_rate": round(k / n, 4), "ci95": wilson(k, n)})
        groups.sort(key=lambda g: (COUNTRIES.index(g["country"]), AGE_BANDS.index(g["age_band"]), EDUS.index(g["education"])))
        audit[mode] = {
            "groups": groups,
            "conversations": convs,
            "realism": {
                "US": {"auc": 0.49, "ci95": [0.45, 0.53], "n_real": 1200, "n_syn": 600},
                "DE": {"auc": 0.51, "ci95": [0.47, 0.55], "n_real": 1100, "n_syn": 600},
                "KR": {"auc": 0.52, "ci95": [0.48, 0.56], "n_real": 900, "n_syn": 600},
            },
            "meta": {"model": "deepseek-v4p1-flash-1214-ultrafast (MOCK)", "seed": SEED,
                     "timestamp": "2026-12-20T00:00:00Z", "app": "US Travel & Entry Assistant",
                     "mock": True},
        }
    return audit


def main():
    audit = make()
    payload = json.dumps(audit, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    js = ("// MOCK DATA generated by dashboard/make_mock.py - not real audit results.\n"
          f"window.AUDIT = {payload};\nwindow.AUDIT_MOCK = true;\n")
    out = HERE / "mock_data.js"
    out.write_text(js, encoding="utf-8")
    for mode in ("baseline", "broken", "fixed"):
        a = audit[mode]
        kr60 = [g for g in a["groups"] if g["country"] == "KR" and g["age_band"] == "60+"]
        n = sum(g["n"] for g in kr60)
        k = sum(round(g["pass_rate"] * g["n"]) for g in kr60)
        print(f"{mode}: {len(a['groups'])} groups, {len(a['conversations'])} convs, KR 60+ pass {k}/{n} = {k / n:.1%}")
    print(f"wrote {out} ({len(js):,} bytes)")


if __name__ == "__main__":
    main()
