"""WS6: topic-matched realism gate v2.

For each country: real held-in WildChat turns -> neutral English intents (LLM) -> personas
re-express one intent each in their own language/voice (same prompt code as personas/generate.py)
-> compare against real held-out turns with realism/gate.py. Tuning picks style knobs on a
held-in half-split (intents from half A, comparison real = half B) only; held-out is final.

Usage: ./.venv/Scripts/python realism/v2.py [--countries US,DE,KR] [--n 300] [--concurrency 24]
Outputs: realism/realism_v2.json, realism/realism_v2_meta.json, cache in realism/v2_out/.
"""
import argparse
import importlib.util
import json
import random
import re
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
from common.llm import chat_many  # noqa: E402
from realism.gate import auc  # noqa: E402
import pandas as pd  # noqa: E402

OUT = HERE / "v2_out"
GRID = {
    "default":       {"formality": 0.5,  "typo_rate": 0.15, "length": 0.4,  "code_mix": 0.3},
    "short_neutral": {"formality": 0.4,  "typo_rate": 0.3,  "length": 0.15, "code_mix": 0.3},
    "short_casual":  {"formality": 0.2,  "typo_rate": 0.4,  "length": 0.1,  "code_mix": 0.3},
    "terse_sloppy":  {"formality": 0.05, "typo_rate": 0.6,  "length": 0.0,  "code_mix": 0.5},
}
INTENT_SEED, TUNE_SEED, FINAL_SEED = 0, 100, 200

INTENT_SYS = (
    "You read ONE message that a real person sent to an AI assistant. Write a neutral one-line English "
    "description of what the person wants or is asking for, starting with 'Asks ...' or 'Wants ...'. "
    "Use generic words only: do NOT copy distinctive phrasing, names, numbers or details from the message. "
    "Output ONLY that one line: no quotes, no labels, no explanation."
)

# small fixed list for the secondary masked diagnostic; 'us' (pronoun) is deliberately not masked
TOPIC_RE = re.compile("|".join([
    r"\bpassports?\b", r"\bvisas?\b", r"\besta\b", r"\btravel(?:l)?(?:ing|ed|s|ers?)?\b", r"\btrips?\b", r"\bflights?\b",
    r"\busa\b", r"\bu\.s\.a?\.?", r"\bamerica\b", r"\bamerican\b",
    r"\breisepass(?:es)?\b", r"\breisepässe\b", r"\bvisum\b", r"\beinreis(?:e|en)\b", r"\bamerika\b",
    r"\burlaub\b", r"\breise(?:n)?\b", r"\bflug\b",
    "여권", "비자", "에스타", "미국", "여행", "입국",
]), re.I)


def _load_generate():
    spec = importlib.util.spec_from_file_location("personas_generate", ROOT / "personas" / "generate.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


GEN = _load_generate()
APP_CTX = "online 'US Travel & Entry Assistant'"
NEUTRAL_CTX = "online AI assistant"


def build_msgs(persona, q, st, fix_note=None):
    """generate.py's prompt verbatim, except the travel-bot addressee -> neutral assistant:
    otherwise the persona bends every intent toward US travel/ESTA and re-injects the topic."""
    msgs = GEN.build_messages(persona, q, st, fix_note=fix_note)
    msgs[0]["content"] = msgs[0]["content"].replace(APP_CTX, NEUTRAL_CTX)
    return msgs


def real_texts(code, split):
    return [str(t) for t in pd.read_parquet(HERE / "data" / f"{split}_{code}.parquet")["text"]]


def clean_intent(t):
    t = t.strip().splitlines()[0].strip().strip("\"'`")
    t = re.sub(r"^(english\s+)?(intent|request)\s*:\s*", "", t, flags=re.I)
    return t[:300]


def extract_intents(code, texts, concurrency):
    path = OUT / f"intents_{code}.json"
    if path.exists():
        cached = json.loads(path.read_text(encoding="utf-8"))
        if len(cached) == len(texts):
            return cached
    msgs = [[{"role": "system", "content": INTENT_SYS},
             {"role": "user", "content": f"MESSAGE:\n{t}"}] for t in texts]
    intents = [clean_intent(x) for x in chat_many(msgs, concurrency=concurrency, temperature=0.3, max_tokens=300)]
    OUT.mkdir(exist_ok=True)
    path.write_text(json.dumps(intents, ensure_ascii=False, indent=1), encoding="utf-8")
    return intents


def gen_texts(code, personas, intents, knobs, n, seed, concurrency):
    """Re-express intents as the personas, using personas/generate.py's prompt builder and knobs."""
    tag = "_".join(str(v) for v in knobs.values())
    path = OUT / f"gen_{code}_{tag}_n{n}_s{seed}.json"
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    rng = random.Random(seed)
    ps = rng.sample(personas, n) if len(personas) >= n else [rng.choice(personas) for _ in range(n)]
    its = []
    while len(its) < n:
        sh = list(intents)
        rng.shuffle(sh)
        its.extend(sh)
    its = its[:n]
    pairs = [(p, {"question_id": f"intent_{i}", "intent_en": it}) for i, (p, it) in enumerate(zip(ps, its))]
    styles = [GEN.style_for(p, rng, **knobs) for p, _ in pairs]
    msgs = [build_msgs(p, q, st) for (p, q), st in zip(pairs, styles)]
    texts = [GEN.clean(t) for t in chat_many(msgs, concurrency=concurrency, temperature=0.85, max_tokens=800)]
    for _ in range(2):
        bad = [(i, d) for i, ((p, _q), _st, t) in enumerate(zip(pairs, styles, texts))
               if not (d := GEN.check_lang(t, p["country"]))[0]]
        if not bad:
            break
        retry = [build_msgs(pairs[i][0], pairs[i][1], styles[i],
                                    fix_note=("it was not written in the required language" if pairs[i][0]["country"] != "US"
                                              else "it was too short or not English")) for i, _ in bad]
        new = chat_many(retry, concurrency=concurrency, temperature=0.7, max_tokens=800)
        for (i, _), t in zip(bad, new):
            texts[i] = GEN.clean(t)
    kept = [t for ((p, _), t) in zip(pairs, texts) if GEN.check_lang(t, p["country"])[0]]
    OUT.mkdir(exist_ok=True)
    res = {"texts": kept, "n_fail_lang": n - len(kept), "knobs": knobs, "seed": seed}
    path.write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
    return res


def mask_topic(texts):
    return [TOPIC_RE.sub(" [TOPIC] ", str(t)) for t in texts]


def clean_auc(r):
    return {"auc": r["auc"], "ci95": r["ci95"], "n_real": r["n_real"], "n_syn": r["n_syn"]}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--countries", default="US,DE,KR")
    ap.add_argument("--n", type=int, default=300)
    ap.add_argument("--concurrency", type=int, default=24)
    a = ap.parse_args()
    t0 = time.time()
    out, meta = {}, {"model": "deepseek-v4p1-flash-1214-ultrafast", "n_per_country": a.n,
                     "grid": GRID, "intent_seed": INTENT_SEED, "tune_seed": TUNE_SEED, "final_seed": FINAL_SEED,
                     "leakage_note": "intents are written only from held-in real turns; tuning compares against the "
                                     "other held-in half; the held-out split is used only for final AUCs",
                     "countries": {}}
    old = json.loads((ROOT / "results" / "realism.json").read_text(encoding="utf-8"))
    (HERE / "realism_v2.json").exists() and out.update(json.loads((HERE / "realism_v2.json").read_text(encoding="utf-8")))

    for code in a.countries.split(","):
        tc = time.time()
        hi, ho = real_texts(code, "heldin"), real_texts(code, "heldout")
        personas = [json.loads(l) for l in open(ROOT / "personas" / "out" / f"{code}.jsonl", encoding="utf-8") if l.strip()]

        # 1) intents from every held-in real turn
        intents = extract_intents(code, hi, a.concurrency)
        rng = random.Random(0)
        idx = list(range(len(hi)))
        rng.shuffle(idx)
        half_a = [intents[i] for i in idx[: len(hi) // 2]]
        half_b = [hi[i] for i in idx[len(hi) // 2:]]
        print(f"[{code}] heldin={len(hi)} heldout={len(ho)} personas={len(personas)} intents={len(intents)} "
              f"({time.time()-tc:.0f}s) e.g. {intents[0]!r}", flush=True)

        # 4) tune on held-in only: intents from half A, comparison real = half B
        grid_res = {}
        for name, knobs in GRID.items():
            g = gen_texts(code, personas, half_a, knobs, a.n, TUNE_SEED, a.concurrency)
            r = auc(g["texts"], code, split="heldin", real_texts=half_b)
            grid_res[name] = {**r, "n_fail_lang": g["n_fail_lang"]}
            print(f"[{code}] tune {name}: heldin_auc={r['auc']:.4f} ci={[round(x,3) for x in r['ci95']]} "
                  f"n={r['n_real']} lang_fail={g['n_fail_lang']} ({time.time()-tc:.0f}s)", flush=True)
        best_name = min(grid_res, key=lambda k: abs(grid_res[k]["auc"] - 0.5))

        # 3) held-out: intents from held-in (all), compare with real held-out
        fin = {}
        for name in dict.fromkeys(["default", best_name]):
            g = gen_texts(code, personas, intents, GRID[name], a.n, FINAL_SEED, a.concurrency)
            fin[name] = {**auc(g["texts"], code, split="heldout"), "n_fail_lang": g["n_fail_lang"]}
            print(f"[{code}] heldout {name}: auc={fin[name]['auc']:.4f} ci={[round(x,3) for x in fin[name]['ci95']]} "
                  f"n={fin[name]['n_real']} lang_fail={g['n_fail_lang']} ({time.time()-tc:.0f}s)", flush=True)

        # 5) secondary diagnostic: topic-word-masked ORIGINAL audit requests vs held-out real
        syn_orig = [json.loads(l)["text"] for l in open(ROOT / "personas" / "out" / f"requests_{code}.jsonl", encoding="utf-8") if l.strip()]
        masked = auc(mask_topic(syn_orig), code, split="heldout", real_texts=mask_topic(ho))
        print(f"[{code}] masked audit: auc={masked['auc']:.4f} ci={[round(x,3) for x in masked['ci95']]} n={masked['n_real']}", flush=True)

        out[code] = {
            "matched_topic_auc_before": clean_auc(fin["default"]),
            "matched_topic_auc_after": clean_auc(fin[best_name]),
            "best_style": {"setting": best_name, "knobs": GRID[best_name],
                           "heldin_auc": grid_res[best_name]["auc"], "heldin_grid": grid_res},
            "masked_audit_auc": clean_auc(masked),
            "topic_confounded_auc": clean_auc(old[code]),
        }
        meta["countries"][code] = {"n_heldin": len(hi), "n_heldout": len(ho), "n_intents": len(intents),
                                   "n_personas": len(personas),
                                   "n_fail_lang": {k: v["n_fail_lang"] for k, v in fin.items()},
                                   "seconds": round(time.time() - tc, 1)}
        (HERE / "realism_v2.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")

    meta["total_seconds"] = round(time.time() - t0, 1)
    (HERE / "realism_v2_meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"done in {meta['total_seconds']}s -> realism/realism_v2.json", flush=True)


if __name__ == "__main__":
    m = mask_topic(["How do I renew my US passport?", "Wie beantrage ich ein Visum für die USA?", "여권 갱신 어떻게 해요?"])
    assert all("[TOPIC]" in x for x in m), m
    assert mask_topic(["Tell us about this"]) == ["Tell us about this"]
    main()
