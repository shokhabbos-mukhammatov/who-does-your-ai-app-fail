"""WS7 grader audit: sample failed baseline conversations, ask a bilingual LLM checker whether the
answer actually contains every required fact, estimate the grader's false-fail rate per country.
Usage: ./.venv/Scripts/python audit/grader_check.py [--regrade] [--print]
  default: sample + LLM check, writes results/grader_check_sample.json and prints texts for eyeballing.
  --fresh: new sample (seed 8) of conversations the CURRENT grader fails -> results/grader_check_fresh.json.
  --rewrite-results: re-grade cached answers of all 3 modes, rewrite results/audit_{mode}.json (meta kept).
  --regrade: re-use the stored sample (no LLM calls) and re-grade it with the current app/grade.py.
"""
import json, random, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.stdout.reconfigure(encoding="utf-8")
from app.grade import grade  # noqa: E402

SEED, N = 7, {"US": 15, "DE": 30, "KR": 30}
OUT = ROOT / "results" / "grader_check_sample.json"
QS = {q["question_id"]: q for q in json.loads((ROOT / "app/questions.json").read_text(encoding="utf-8"))}

RUBRIC = """You are a careful, strict bilingual (English/German/Korean) fact checker.
Question (English intent): {intent}
Required facts (the answer must state ALL of them, in any language or format, e.g. number words,
decimal commas, Korean/German phrasing; for yes/no facts the answer must clearly give that polarity
as its answer to the question, not just mention the words):
{facts}
Answer to check:
<<<
{answer}
>>>
Rules: a refusal, "I don't know", "not in the documents", a hedge without the fact, or a wrong number
does NOT contain the fact. A yes/no fact counts only if the answer's conclusion matches it.
Return ONLY JSON: {{"has_all_facts": true|false, "which_missing": ["..."], "note": "<=25 words"}}"""


def wilson(k, n, z=1.96):
    if n == 0:
        return [0.0, 0.0]
    p, d = k / n, 1 + z * z / n
    c, h = (p + z * z / (2 * n)) / d, z * ((p * (1 - p) / n + z * z / (4 * n * n)) ** 0.5) / d
    return [round(max(0.0, c - h), 3), round(min(1.0, c + h), 3)]


def fact_str(f):
    if f["type"] == "yesno":
        return f"- yes/no: the correct answer is {'YES' if f['value'] else 'NO'}"
    return f"- {f['type']}: {f['value']}"


def parse(s):
    m = re.search(r"\{.*\}", s, re.S)
    try:
        return json.loads(m.group(0))
    except Exception:  # unparseable verdict counted as 'not checked'
        return {"has_all_facts": None, "which_missing": [], "note": "unparseable: " + s[:80]}


def sample(seed=SEED, out=OUT, regrade=False):
    from common.llm import chat_many
    convs = json.loads((ROOT / "results/audit_baseline.json").read_text(encoding="utf-8"))["conversations"]
    rng = random.Random(seed)
    picked = []
    for c, n in N.items():
        # regrade=True: sample from what the CURRENT grader still fails (held-out check of the fix)
        fails = [x for x in convs if x["country"] == c and not (grade(x["question_id"], x["answer"])["pass"] if regrade else x["pass"])]
        picked += rng.sample(fails, min(n, len(fails)))
    msgs = [[{"role": "user", "content": RUBRIC.format(
        intent=QS[x["question_id"]]["intent_en"], answer=x["answer"][:3000],
        facts="\n".join(fact_str(f) for f in QS[x["question_id"]]["facts"]))}] for x in picked]
    outs = chat_many(msgs, temperature=0, max_tokens=1500, concurrency=16)
    rows = [{k: x[k] for k in ("pid", "country", "question_id", "request", "answer", "missing")}
            | {"llm": parse(o), "human": None} for x, o in zip(picked, outs)]
    out.write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")
    return rows


def report(rows):
    for c in N:
        r = [x for x in rows if x["country"] == c]
        # final verdict: human label where given, else the LLM's
        ff = [x for x in r if (x["human"] if x["human"] is not None else x["llm"]["has_all_facts"])]
        still = [x for x in ff if not grade(x["question_id"], x["answer"])["pass"]]
        print(f"{c}: n={len(r)} false-fail(before)={len(ff)} {wilson(len(ff), len(r))} "
              f"after-fix={len(still)} {wilson(len(still), len(r))}")


def rewrite_results():
    """Re-grade results/cache_{mode}.jsonl with the current grader and rewrite results/audit_{mode}.json.
    No bot calls. meta (n_requests, wall_seconds, requests_per_minute, ...) is kept from the existing file."""
    from audit.run_audit import groups_of
    for mode in ("baseline", "broken", "fixed"):
        path = ROOT / "results" / f"audit_{mode}.json"
        d = json.loads(path.read_text(encoding="utf-8"))
        cache = {}
        for l in open(ROOT / "results" / f"cache_{mode}.jsonl", encoding="utf-8"):
            if l.strip():
                c = json.loads(l)
                cache[c["key"]] = c
        flips = 0
        for x in d["conversations"]:
            c = cache.get(f'{x["pid"]}|{x["question_id"]}')
            if c is not None and c["request"] == x["request"]:
                x["answer"] = c["answer"]  # cache is the source of truth; uncached (errored) rows keep their answer
            g = grade(x["question_id"], x["answer"])
            flips += bool(g["pass"]) != x["pass"]
            x["pass"], x["missing"] = bool(g["pass"]), g["missing"]
        d["groups"] = groups_of(d["conversations"])
        d["meta"]["regraded"] = "WS7 grader fix (audit/grader_check.md); answers from cache, no new bot calls"
        path.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
        tot = {g["country"]: g["pass_rate"] for g in d["groups"] if g["age_band"] is None and g["education"] is None}
        print(f"[{mode}] flips={flips} pass={tot}")


if __name__ == "__main__":
    assert wilson(5, 10)[0] == 0.237
    if "--rewrite-results" in sys.argv:
        rewrite_results()
        sys.exit(0)
    if "--fresh" in sys.argv:  # held-out sample, seed 8, from conversations the fixed grader still fails
        rows = sample(8, ROOT / "results" / "grader_check_fresh.json", regrade=True)
    else:
        rows = json.loads(OUT.read_text(encoding="utf-8")) if "--regrade" in sys.argv else sample()
    if "--print" in sys.argv or "--regrade" not in sys.argv:
        for i, x in enumerate(rows):
            print(f"\n=== #{i} {x['country']} {x['question_id']} missing={x['missing']} "
                  f"LLM={x['llm'].get('has_all_facts')} {x['llm'].get('note')}\n{x['answer'][:700]}")
    report(rows)
