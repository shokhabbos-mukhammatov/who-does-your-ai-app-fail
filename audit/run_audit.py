"""WS5 audit runner: send every persona request to app.bot.answer in each mode, grade, aggregate by group.
Usage: ./.venv/Scripts/python audit/run_audit.py [--modes baseline,broken,fixed] [--limit N]
Writes results/audit_{mode}.json (BUILD_PLAN contract) and caches answers in results/cache_{mode}.jsonl."""
import argparse, json, math, sys, time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from app.bot import answer  # noqa: E402
from app.grade import grade  # noqa: E402
from common.llm import DEFAULT_MODEL  # noqa: E402

RES = ROOT / "results"
COUNTRIES = ["US", "DE", "KR"]
SEED = 42  # personas/requests were generated with seed 42; bot runs at temperature 0


def jl(path):
    return [json.loads(l) for l in open(path, encoding="utf-8") if l.strip()]


def wilson(k, n, z=1.96):
    if n == 0:
        return [0.0, 0.0]
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return [round(max(0.0, c - h), 4), round(min(1.0, c + h), 4)]


def load_rows(limit=0):
    rows = []
    for c in COUNTRIES:
        pers = {p["pid"]: p for p in jl(ROOT / f"personas/out/{c}.jsonl")}
        reqs = jl(ROOT / f"personas/out/requests_{c}.jsonl")
        reqs = reqs[:limit] if limit else reqs
        for r in reqs:
            p = pers[r["pid"]]
            rows.append({"pid": r["pid"], "country": c, "question_id": r["question_id"],
                         "age_band": p["age_band"], "education": p["education"], "request": r["text"]})
    return rows


def run_mode(mode, rows, conc):
    cache_path = RES / f"cache_{mode}.jsonl"
    key = lambda r: f'{r["pid"]}|{r["question_id"]}'
    cache = {}
    if cache_path.exists():  # cache keyed by pid+question, reused only if the request text still matches
        for c in jl(cache_path):
            cache[c["key"]] = c
    todo = [r for r in rows if key(r) not in cache or cache[key(r)]["request"] != r["request"]]
    t0 = time.time()
    errors = 0
    if todo:
        def work(r):
            try:
                return answer(r["request"], mode), None
            except Exception as e:  # keep the run going; failed calls are reported and not cached
                return "", f"{type(e).__name__}: {e}"[:300]
        with ThreadPoolExecutor(conc) as ex, open(cache_path, "a", encoding="utf-8") as f:
            for i, (r, (ans, err)) in enumerate(zip(todo, ex.map(work, todo)), 1):
                if err:
                    errors += 1
                    print(f"[{mode}] error {r['pid']}: {err}", flush=True)
                    cache[key(r)] = {"key": key(r), "request": r["request"], "answer": ""}
                    continue
                c = {"key": key(r), "request": r["request"], "answer": ans}
                cache[key(r)] = c
                f.write(json.dumps(c, ensure_ascii=False) + "\n")
                if i % 200 == 0:
                    el = time.time() - t0
                    print(f"[{mode}] {i}/{len(todo)} {el:.0f}s {i / el * 60:.0f} req/min", flush=True)
    wall = time.time() - t0
    convs = []
    for r in rows:
        ans = cache[key(r)]["answer"]
        g = grade(r["question_id"], ans)
        convs.append({**r, "answer": ans, "pass": bool(g["pass"]), "missing": g["missing"]})
    return convs, wall, len(todo), errors


def groups_of(convs):
    out = []
    def add(country, age, edu, sel):
        k = sum(c["pass"] for c in sel)
        out.append({"country": country, "age_band": age, "education": edu, "n": len(sel),
                    "pass_rate": round(k / len(sel), 4) if sel else None, "ci95": wilson(k, len(sel))})
    for c in COUNTRIES:
        cc = [x for x in convs if x["country"] == c]
        add(c, None, None, cc)
        for a in sorted({x["age_band"] for x in cc}):
            add(c, a, None, [x for x in cc if x["age_band"] == a])
        for e in sorted({x["education"] for x in cc}):
            add(c, None, e, [x for x in cc if x["education"] == e])
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--modes", default="baseline,broken,fixed")
    ap.add_argument("--limit", type=int, default=0, help="per-country cap (smoke tests)")
    ap.add_argument("--concurrency", type=int, default=16)
    a = ap.parse_args()
    RES.mkdir(exist_ok=True)
    rows = load_rows(a.limit)
    realism_path = RES / "realism.json"  # written by audit/realism_auc.py
    realism = json.loads(realism_path.read_text(encoding="utf-8")) if realism_path.exists() else {}
    for mode in a.modes.split(","):
        convs, wall, n_called, errors = run_mode(mode, rows, a.concurrency)
        rpm = round(n_called / wall * 60, 1) if n_called and wall > 0 else None
        out = {"groups": groups_of(convs), "conversations": convs, "realism": realism,
               "meta": {"model": DEFAULT_MODEL, "seed": SEED, "mode": mode,
                        "timestamp": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                        "app": "US Travel & Entry Assistant", "mock": False, "n_requests": len(convs),
                        "n_api_calls_this_run": n_called, "errors": errors,
                        "wall_seconds": round(wall, 1), "requests_per_minute": rpm}}
        (RES / f"audit_{mode}.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
        tot = {g["country"]: g["pass_rate"] for g in out["groups"] if g["age_band"] is None and g["education"] is None}
        print(f"[{mode}] n={len(convs)} called={n_called} errors={errors} wall={wall:.1f}s rpm={rpm} pass={tot}", flush=True)


if __name__ == "__main__":
    assert wilson(0, 10)[0] == 0.0 and abs(wilson(5, 10)[0] - 0.2366) < 1e-3  # Wilson self-check
    main()
