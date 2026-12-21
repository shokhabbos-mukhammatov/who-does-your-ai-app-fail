"""WS6b: realism gate v3 - few-shot style transfer.

Same task as v2 (persona re-expresses one held-in intent), but each prompt also gets:
  - k randomly drawn REAL held-in requests of the same country as style examples
    ("write the way these real people write: length, punctuation, casing, typos, directness;
     do NOT copy their content"), and
  - a length target sampled from the real held-in length distribution ("about N characters").
Tuning: k in {3,5,8} x length target on/off on a held-in half-split (exemplars, intents and
lengths from half A; comparison real = half B). Final: held-out AUC using exemplars, intents and
lengths from held-in only. Every prompt is asserted to contain no held-out text.
Copy check: max char 5-gram Jaccard of each synthetic text vs every held-in real text; outputs
with Jaccard > 0.6 vs the exemplar pool are rejected.

Usage: ./.venv/Scripts/python realism/v3.py [--countries US,DE,KR] [--n 300] [--concurrency 32]
Outputs: realism/realism_v3.json, cache in realism/v3_out/.
Export: style_prompt_messages(persona, intent_or_question_en, country, seed) -> messages list.
"""
import argparse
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
from realism.gate import ALIASES, auc  # noqa: E402
from realism import v2 as V2  # noqa: E402

GEN = V2.GEN
OUT = HERE / "v3_out"
KS = [3, 5, 8]
LEN_OPTS = [False, True]
# v2's per-country best style knobs (only formality/typo/code_mix are used; length is handled by target)
KNOBS = {"US": V2.GRID["short_casual"], "DE": V2.GRID["short_neutral"], "KR": V2.GRID["short_neutral"]}
TUNE_SEED, FINAL_SEED, COPY_MAX = 100, 200, 0.6
DEFAULT_SETTING = {"k": 5, "length_target": True}


def _code(country):
    c = str(country)
    return ALIASES.get(c.lower(), c.upper())


def _style_block(persona, code, st):
    reg = ("very casual and informal, like a quick chat message" if st["formality"] < 0.3 else
           "polite and fairly formal, like a careful email" if st["formality"] > 0.7 else
           "neutral everyday register")
    cm = ("use the common English terms people actually use (e.g. ESTA, Visa Waiver Program, passport) and otherwise stay in the native language"
          if st["code_mix"] > 0.45 else
          "keep the native language mostly pure, only using established proper names/acronyms (e.g. ESTA, USA)" if st["code_mix"] < 0.15 else
          "mostly native language with the occasional everyday English loanword where natural")
    typo = ("Include 1-2 natural human typos or sloppy punctuation (do NOT mention them)."
            if st["typo_this_message"] else "Use normal spelling; no typos.")
    if code == "DE":
        lang_rule = "Write ONLY in German (Deutsch), natural German grammar and spelling (English acronyms like ESTA/USA are fine)."
    elif code == "KR":
        lang_rule = "Write ONLY in Korean using Hangul (English acronyms like ESTA, USA are fine; do not write whole sentences in English)."
    else:
        lang_rule = "Write ONLY in English (US), as an American would type it."
    return lang_rule, reg, cm, typo


def build_v3(persona, intent_en, code, exemplars, st, len_target=None, fix_note=None):
    lang_rule, reg, cm, typo = _style_block(persona, code, st)
    ex_block = "\n".join(f"{i + 1}. {str(t).strip()}" for i, t in enumerate(exemplars))
    length_line = (f"- Length: about {int(len_target)} characters (aim close to this).\n"
                   if len_target is not None else "")
    sys_msg = (
        "You are simulating a realistic member of the public writing ONE message to an online "
        "AI assistant. You are the USER, not the assistant. Write the user's single "
        "question in first person, shaped by their real life, age, region and education. "
        "Do NOT answer the question. Do NOT mention these instructions. "
        "Output ONLY the message text: no quotes, no labels, no translation, no explanation."
    )
    user_msg = (
        f"PERSONA (census-grounded):\n{persona['persona_text'][:1800]}\n\n"
        f"Demographics: age {persona['age']}, {persona['sex']}, education: {persona['education']}, "
        f"region: {persona['region']}, occupation: {persona['occupation']}.\n\n"
        f"WHAT THIS PERSON WANTS TO ASK (English intent, do not copy wording):\n{intent_en}\n\n"
        f"REAL EXAMPLES of messages that real people from this country sent to an AI assistant "
        f"(STYLE ONLY - do NOT copy their content, topics or wording):\n{ex_block}\n\n"
        f"Write the way these real people write: same length, punctuation, casing, typos and directness. "
        f"Write about YOUR question above, not about the examples.\n\n"
        f"STYLE:\n"
        f"- Language: {lang_rule}\n"
        f"- Register: {reg}.\n"
        f"{length_line}"
        f"- Language mixing: {cm}.\n"
        f"- Typing: {typo}\n"
        f"- Voice: phrasing, vocabulary and concerns typical for a {persona['age']}-year-old "
        f"({persona['occupation'] or 'resident'}) in {persona['region']}. Make it specific and human, not generic.\n"
        + (f"- CORRECTION: your previous draft failed: {fix_note}. Rewrite it correctly.\n" if fix_note else "")
        + "\nOutput ONLY the user's message."
    )
    return [{"role": "system", "content": sys_msg}, {"role": "user", "content": user_msg}]


def _ngrams(t):
    t = re.sub(r"\s+", " ", str(t).lower())
    return {t[i:i + 5] for i in range(len(t) - 4)} if len(t) >= 5 else set()


def max_jaccard(syn, refs):
    ref_sets = [_ngrams(r) for r in refs]
    out = []
    for s in syn:
        a = _ngrams(s)
        if not a:
            out.append(0.0)
            continue
        best = 0.0
        for b in ref_sets:
            if not b:
                continue
            j = len(a & b) / len(a | b)
            if j > best:
                best = j
        out.append(best)
    return out


def copy_check(syn, heldin):
    j = max_jaccard(syn, heldin)
    s = sorted(j)
    return {"median_max_jaccard": s[len(s) // 2] if s else 0.0,
            "share_gt_0.5": sum(x > 0.5 for x in j) / len(j) if j else 0.0,
            "n_gt_0.6": sum(x > COPY_MAX for x in j), "n_syn": len(j)}


def _assert_no_heldout_prompts(prompts, heldout, heldin):
    """Held-out texts must never enter a prompt (an exact held-out text that is merely a substring
    of a held-in exemplar is not a leak, so it is excluded from the substring scan)."""
    assert not (set(map(str, heldout)) & set(map(str, heldin))), "text appears in both held-in and held-out"
    hi_blob = "\n".join(map(str, heldin))
    hits = [h for h in map(str, heldout) if len(h) >= 10 and h not in hi_blob and any(h in p for p in prompts)]
    assert not hits, f"{len(hits)} held-out texts appear in prompts"
    return 0


def gen_texts(code, personas, intents, ex_pool, len_pool, k, length_target, n, seed, concurrency,
              ex_seed, heldout_guard=None, heldin_for_guard=None):
    tag = f"k{k}_lt{int(length_target)}"
    path = OUT / f"genv3_{code}_{tag}_n{n}_s{seed}_e{ex_seed}.json"
    if path.exists():
        res = json.loads(path.read_text(encoding="utf-8"))
        if heldout_guard is not None:
            assert res.get("heldout_leak_checked") is True, "cached file predates the held-out guard"
        return res
    if heldout_guard is not None:
        assert not (set(map(str, ex_pool)) & set(map(str, heldout_guard))), "held-out text in exemplar pool"
    rng = random.Random(seed)
    ps = rng.sample(personas, n) if len(personas) >= n else [rng.choice(personas) for _ in range(n)]
    its = []
    while len(its) < n:
        sh = list(intents)
        rng.shuffle(sh)
        its.extend(sh)
    its = its[:n]
    ex_lists, lens, styles, msgs = [], [], [], []
    for i, (p, it) in enumerate(zip(ps, its)):
        r = random.Random(f"{ex_seed}:{code}:{seed}:{i}")
        exs = r.sample(ex_pool, k)
        lt = r.choice(len_pool) if length_target else None
        st = GEN.style_for(p, r, **KNOBS[code])
        ex_lists.append(exs)
        lens.append(lt)
        styles.append(st)
        msgs.append(build_v3(p, it, code, exs, st, lt))
    leak_checked = False
    if heldout_guard is not None:
        _assert_no_heldout_prompts([m[1]["content"] for m in msgs], heldout_guard, heldin_for_guard)
        leak_checked = True
    texts = [GEN.clean(t) for t in chat_many(msgs, concurrency=concurrency, temperature=0.85, max_tokens=800)]
    for _ in range(2):
        bad = [i for i, t in enumerate(texts) if not GEN.check_lang(t, code)[0]]
        if not bad:
            break
        note = ("it was not written in the required language" if code != "US"
                else "it was too short or not English")
        retry = [build_v3(ps[i], its[i], code, ex_lists[i], styles[i], lens[i], fix_note=note) for i in bad]
        new = chat_many(retry, concurrency=concurrency, temperature=0.7, max_tokens=800)
        for i, t in zip(bad, new):
            texts[i] = GEN.clean(t)
    jac = max_jaccard(texts, ex_pool)
    copy_rej = [j > COPY_MAX for j in jac]
    kept = [t for t, cr in zip(texts, copy_rej) if not cr and GEN.check_lang(t, code)[0]]
    OUT.mkdir(exist_ok=True)
    res = {"texts": kept, "n": n, "n_fail_lang": n - len(kept) - sum(copy_rej),
           "n_reject_copy": sum(copy_rej), "k": k, "length_target": length_target,
           "seed": seed, "ex_seed": ex_seed, "heldout_leak_checked": leak_checked}
    path.write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
    return res


def _best_setting(code):
    p = HERE / "realism_v3.json"
    if p.exists():
        d = json.loads(p.read_text(encoding="utf-8"))
        if code in d and "best_setting" in d[code]:
            return d[code]["best_setting"]
    return DEFAULT_SETTING


def style_prompt_messages(persona, intent_or_question_en, country, seed, k=None, length_target=None):
    """Best-setting generator for AUDIT requests: returns OpenAI-style messages for one persona and
    one English intent/question (e.g. app/questions.json intent_en). Exemplars and the length target
    are drawn only from held-in real turns of `country` (no held-out text ever enters a prompt)."""
    code = _code(country)
    best = _best_setting(code)
    k = int(best["k"] if k is None else k)
    length_target = bool(best["length_target"] if length_target is None else length_target)
    p = dict(persona)
    p["country"] = code
    hi = V2.real_texts(code, "heldin")
    r = random.Random(f"audit:{code}:{seed}")
    exs = r.sample(hi, k)
    lt = r.choice([len(t) for t in hi]) if length_target else None
    st = GEN.style_for(p, r, **KNOBS[code])
    return build_v3(p, intent_or_question_en, code, exs, st, lt)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--countries", default="US,DE,KR")
    ap.add_argument("--n", type=int, default=300)
    ap.add_argument("--concurrency", type=int, default=32)
    a = ap.parse_args()
    t0 = time.time()
    out = {}
    if (HERE / "realism_v3.json").exists():
        out.update(json.loads((HERE / "realism_v3.json").read_text(encoding="utf-8")))

    for code in a.countries.split(","):
        tc = time.time()
        hi, ho = V2.real_texts(code, "heldin"), V2.real_texts(code, "heldout")
        personas = [json.loads(l) for l in open(ROOT / "personas" / "out" / f"{code}.jsonl", encoding="utf-8") if l.strip()]
        intents = V2.extract_intents(code, hi, a.concurrency)
        rng = random.Random(0)
        idx = list(range(len(hi)))
        rng.shuffle(idx)
        a_idx, b_idx = idx[: len(hi) // 2], idx[len(hi) // 2:]
        half_a, half_b = [hi[i] for i in a_idx], [hi[i] for i in b_idx]
        half_a_int = [intents[i] for i in a_idx]
        print(f"[{code}] heldin={len(hi)} heldout={len(ho)} personas={len(personas)} "
              f"median_len heldin={sorted(map(len, hi))[len(hi)//2]} heldout={sorted(map(len, ho))[len(ho)//2]} "
              f"({time.time()-tc:.0f}s)", flush=True)

        grid = {}
        for k in KS:
            for lt in LEN_OPTS:
                name = f"k{k}_{'len' if lt else 'nolen'}"
                g = gen_texts(code, personas, half_a_int, half_a, [len(t) for t in half_a],
                              k, lt, a.n, TUNE_SEED, a.concurrency, ex_seed=TUNE_SEED)
                r = auc(g["texts"], code, split="heldin", real_texts=half_b)
                grid[name] = {**r, "n_fail_lang": g["n_fail_lang"], "n_reject_copy": g["n_reject_copy"]}
                print(f"[{code}] tune {name}: heldin_auc={r['auc']:.4f} ci={[round(x,3) for x in r['ci95']]} "
                      f"n={r['n_real']} lang_fail={g['n_fail_lang']} copy_rej={g['n_reject_copy']} ({time.time()-tc:.0f}s)", flush=True)
        best_name = min(grid, key=lambda nm: abs(grid[nm]["auc"] - 0.5))
        best_k = int(best_name.split("_")[0][1:])
        best_lt = best_name.endswith("_len")

        # held-out: exemplars, intents and lengths from ALL held-in; guarded against held-out leakage
        g = gen_texts(code, personas, intents, hi, [len(t) for t in hi], best_k, best_lt, a.n,
                      FINAL_SEED, a.concurrency, ex_seed=FINAL_SEED, heldout_guard=ho, heldin_for_guard=hi)
        r = auc(g["texts"], code, split="heldout")
        cc = copy_check(g["texts"], hi)
        syn_lens = sorted(map(len, g["texts"]))
        print(f"[{code}] heldout {best_name}: auc={r['auc']:.4f} ci={[round(x,3) for x in r['ci95']]} "
              f"n={r['n_real']} lang_fail={g['n_fail_lang']} copy_rej={g['n_reject_copy']} "
              f"copy_med_j={cc['median_max_jaccard']:.3f} share>0.5={cc['share_gt_0.5']:.3f} "
              f"med_len_syn={syn_lens[len(syn_lens)//2] if syn_lens else None} ({time.time()-tc:.0f}s)", flush=True)

        out[code] = {
            "heldout_auc": {"auc": r["auc"], "ci95": r["ci95"], "n_real": r["n_real"], "n_syn": r["n_syn"]},
            "best_setting": {"k": best_k, "length_target": best_lt, "setting": best_name,
                             "heldin_auc": grid[best_name]["auc"], "knobs": KNOBS[code]},
            "heldin_grid": grid,
            "copy_check": cc,
            "n_fail_lang": g["n_fail_lang"], "n_reject_copy": g["n_reject_copy"],
            "heldout_prompt_leaks": 0,
            "median_len_syn": syn_lens[len(syn_lens) // 2] if syn_lens else None,
            "median_len_real_heldout": sorted(map(len, ho))[len(ho) // 2],
        }
        (HERE / "realism_v3.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")

    print(f"done in {time.time()-t0:.0f}s -> realism/realism_v3.json", flush=True)


if __name__ == "__main__":
    # self-checks
    assert max_jaccard(["hello world"], ["hello world"])[0] == 1.0
    assert max_jaccard(["abc"], ["abcdefgh"])[0] == 0.0
    assert copy_check(["hello world"], ["hello world"])["share_gt_0.5"] == 1.0
    _assert_no_heldout_prompts(["prompt with heldin"], ["heldout text xyz"], ["heldin"])
    try:
        _assert_no_heldout_prompts(["prompt with heldout text xyz"], ["heldout text xyz"], ["heldin"])
        raise SystemExit("guard failed to fire")
    except AssertionError:
        pass
    main()
