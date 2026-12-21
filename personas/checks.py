"""Checks for WS3 outputs. Usage: python personas/checks.py"""
import glob
import json
import os
import re
import sys
from collections import Counter

import pyarrow.parquet as pq

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from personas.generate import check_lang, HANGUL, LATIN  # noqa: E402

OUT = os.path.join(ROOT, "personas", "out")
CACHE = os.path.join(ROOT, "personas", "cache")


def jl(path):
    with open(path, encoding="utf-8") as f:
        return [json.loads(l) for l in f if l.strip()]


def main():
    report = {}
    reqs = {c: jl(os.path.join(OUT, f"requests_{c}.jsonl")) for c in ["US", "DE", "KR"]}
    pers = {c: jl(os.path.join(OUT, f"{c}.jsonl")) for c in ["US", "DE", "KR"]}

    # (a) language / script
    print("=== (a) Language / script check ===")
    lang_rep = {}
    for c, rows in reqs.items():
        ok = 0
        details = []
        for r in rows:
            good, d = check_lang(r["text"], c)
            ok += good
            details.append((good, d))
        n = len(rows)
        pct = 100.0 * ok / max(n, 1)
        lang_rep[c] = {"n": n, "pass": ok, "pass_pct": round(pct, 2)}
        if c == "KR":
            ratios = []
            for r in rows:
                letters = HANGUL.findall(r["text"]) + LATIN.findall(r["text"])
                ratios.append(len(HANGUL.findall(r["text"])) / max(len(letters), 1))
            ratios.sort()
            lang_rep[c]["hangul_ratio_min"] = round(ratios[0], 3)
            lang_rep[c]["hangul_ratio_median"] = round(ratios[len(ratios) // 2], 3)
        if c == "DE":
            de_hits = [int(re.search(r"de_hits=(\d+)", d).group(1)) for _, d in details]
            uml = sum(1 for r in rows if re.search(r"[äöüßÄÖÜ]", r["text"]))
            lang_rep[c]["min_de_hits"] = min(de_hits)
            lang_rep[c]["pct_with_umlaut_or_ss"] = round(100.0 * uml / max(n, 1), 1)
        print(f"  {c}: {ok}/{n} pass ({pct:.1f}%)", {k: v for k, v in lang_rep[c].items() if k not in ("n", "pass", "pass_pct")})
    report["language"] = lang_rep

    # (b) distributions: sample vs full shard adults
    print("\n=== (b) Persona distributions (sample vs shard adults) ===")
    dist_rep = {}
    for c in ["US", "DE", "KR"]:
        files = glob.glob(os.path.join(CACHE, c, "data", "*.parquet"))
        full = pq.read_table(files[0], columns=["age", "education_level"]).to_pandas()
        full = full[full["age"] >= 18]
        s = pers[c]
        bands = Counter(p["age_band"] for p in s)
        print(f"  {c} n={len(s)} age bands: " + ", ".join(f"{b}={bands.get(b, 0)} ({100*bands.get(b,0)/len(s):.1f}%)" for b in ["18-29", "30-44", "45-59", "60+"]))
        # shard adults reference
        fb = Counter("18-29" if a <= 29 else "30-44" if a <= 44 else "45-59" if a <= 59 else "60+" for a in full["age"])
        print("     shard adults: " + ", ".join(f"{b}={100*fb[b]/len(full):.1f}%" for b in ["18-29", "30-44", "45-59", "60+"]))
        edu = Counter(p["education"] for p in s)
        print("     education: " + ", ".join(f"{k}={v} ({100*v/len(s):.1f}%)" for k, v in edu.most_common()))
        reg = Counter(p["region"] for p in s)
        print(f"     regions: {len(reg)} distinct; top5: " + ", ".join(f"{k}={v}" for k, v in reg.most_common(5)))
        dist_rep[c] = {"n": len(s), "age_bands": dict(bands), "education": dict(edu),
                       "regions_distinct": len(reg), "regions_top5": dict(reg.most_common(5))}
    report["distributions"] = dist_rep

    # question coverage
    print("\n=== Question coverage ===")
    qcov = {}
    for c, rows in reqs.items():
        qc = Counter(r["question_id"] for r in rows)
        qcov[c] = dict(qc)
        print(f"  {c}: {len(qc)} distinct questions, min={min(qc.values())}, max={max(qc.values())}")
    report["question_coverage"] = qcov

    # (d) examples
    print("\n=== (d) 5 example requests per country ===")
    ex = {}
    for c, rows in reqs.items():
        ex[c] = []
        step = max(len(rows) // 5, 1)
        for r in rows[::step][:5]:
            ex[c].append({"pid": r["pid"], "question_id": r["question_id"], "text": r["text"]})
            print(f"  [{c}] ({r['question_id']}) {r['text']}")
    report["examples"] = ex

    with open(os.path.join(OUT, "checks_report.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
    print("\nsaved -> personas/out/checks_report.json")


if __name__ == "__main__":
    main()
