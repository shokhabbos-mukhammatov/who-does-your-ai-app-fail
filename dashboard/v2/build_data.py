#!/usr/bin/env python3
"""Build dashboard/v2/data.js from results/audit_{baseline,broken,fixed}.json.

Stdlib only. Usage:
    ./.venv/Scripts/python dashboard/v2/build_data.py
    ./.venv/Scripts/python dashboard/v2/build_data.py --results-dir path/to/results --out path/to/data.js

Writes window.AUDIT, window.AUDIT_MOCK = false, window.QUESTIONS, window.PERSONAS.
Contract (BUILD_PLAN.md / FRONTEND_SPEC.md):
  {"groups":[{"country","age_band","education","n","pass_rate","ci95":[lo,hi]}],
   "conversations":[{"pid","country","question_id","request","answer","pass","missing"}],
   "realism":{country: {"auc","ci95":[lo,hi],"n_real","n_syn"}},
   "meta":{"model","seed","timestamp"}}

Conversations get `age_band`/`education` joined from personas/out/{US,DE,KR}.jsonl
when missing. Exits 1 with a clear message on bad input.
"""
import argparse
import json
import sys
from pathlib import Path

MODES = ("baseline", "broken", "fixed")
HERE = Path(__file__).resolve().parent          # dashboard/v2
ROOT = HERE.parent.parent                       # project root
SNIPPET_MAX = 200


class ContractError(ValueError):
    pass


def _num(v, where):
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        raise ContractError(f"{where}: expected number, got {type(v).__name__}")
    return float(v)


def _str(v, where, allow_empty=True):
    if not isinstance(v, str) or (not allow_empty and not v.strip()):
        raise ContractError(f"{where}: expected string")
    return v


def _ci(v, where):
    if not isinstance(v, list) or len(v) != 2:
        raise ContractError(f"{where}: ci95 must be [lo, hi]")
    lo, hi = _num(v[0], where + "[0]"), _num(v[1], where + "[1]")
    if not (0.0 <= lo <= hi <= 1.0):
        raise ContractError(f"{where}: ci95 out of range or lo > hi: {v}")
    return [lo, hi]


def validate_mode(mode, obj):
    """Validate one audit_{mode}.json; return a normalized copy. Raises ContractError."""
    if not isinstance(obj, dict):
        raise ContractError(f"{mode}: top level must be an object")
    for key in ("groups", "conversations", "realism", "meta"):
        if key not in obj:
            raise ContractError(f"{mode}: missing key '{key}'")
    if not isinstance(obj["groups"], list) or not obj["groups"]:
        raise ContractError(f"{mode}: groups must be a non-empty list")
    if not isinstance(obj["conversations"], list):
        raise ContractError(f"{mode}: conversations must be a list")
    if not isinstance(obj["realism"], dict):
        raise ContractError(f"{mode}: realism must be an object")
    if not isinstance(obj["meta"], dict):
        raise ContractError(f"{mode}: meta must be an object")

    groups = []
    for i, g in enumerate(obj["groups"]):
        w = f"{mode}.groups[{i}]"
        if not isinstance(g, dict):
            raise ContractError(f"{w}: must be an object")
        n = g.get("n")
        if isinstance(n, bool) or not isinstance(n, int) or n < 0:
            raise ContractError(f"{w}.n: expected non-negative int")
        pr = _num(g.get("pass_rate"), w + ".pass_rate")
        if not 0.0 <= pr <= 1.0:
            raise ContractError(f"{w}.pass_rate: out of [0,1]")
        # The non-grouping dimension is null (or absent) in direct group rows; core.js
        # detects direct rows by that null, so keep it null rather than "".
        age_band = None if g.get("age_band") in (None, "") else _str(g.get("age_band"), w + ".age_band")
        education = None if g.get("education") in (None, "") else _str(g.get("education"), w + ".education")
        groups.append({
            "country": _str(g.get("country"), w + ".country", False),
            "age_band": age_band,
            "education": education,
            "n": n,
            "pass_rate": pr,
            "ci95": _ci(g.get("ci95"), w + ".ci95"),
        })

    conversations = []
    for i, c in enumerate(obj["conversations"]):
        w = f"{mode}.conversations[{i}]"
        if not isinstance(c, dict):
            raise ContractError(f"{w}: must be an object")
        if not isinstance(c.get("pass"), bool):
            raise ContractError(f"{w}.pass: expected bool")
        missing = c.get("missing", [])
        if not isinstance(missing, list):
            raise ContractError(f"{w}.missing: expected list")
        out = {
            "pid": _str(c.get("pid"), w + ".pid", False),
            "country": _str(c.get("country"), w + ".country", False),
            "question_id": _str(c.get("question_id"), w + ".question_id", False),
            "request": _str(c.get("request"), w + ".request"),
            "answer": _str(c.get("answer"), w + ".answer"),
            "pass": c["pass"],
            "missing": [str(m) for m in missing],
        }
        for extra in ("age_band", "education"):
            if isinstance(c.get(extra), str) and c[extra]:
                out[extra] = c[extra]
        conversations.append(out)

    realism = {}
    for country, r in obj["realism"].items():
        w = f"{mode}.realism[{country}]"
        if not isinstance(r, dict):
            raise ContractError(f"{w}: must be an object")
        auc = _num(r.get("auc"), w + ".auc")
        if not 0.0 <= auc <= 1.0:
            raise ContractError(f"{w}.auc: out of [0,1]")
        realism[str(country)] = {
            "auc": auc,
            "ci95": _ci(r.get("ci95"), w + ".ci95"),
            "n_real": int(_num(r.get("n_real", 0), w + ".n_real")),
            "n_syn": int(_num(r.get("n_syn", 0), w + ".n_syn")),
        }

    meta = dict(obj["meta"])
    meta["model"] = str(meta.get("model", ""))
    return {"groups": groups, "conversations": conversations, "realism": realism, "meta": meta}


def load_questions(path):
    """Validate app/questions.json; return a normalized list."""
    path = Path(path)
    if not path.is_file():
        raise ContractError(f"missing questions file: {path.name}")
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as e:
        raise ContractError(f"{path.name}: invalid JSON: {e}")
    if not isinstance(raw, list) or not raw:
        raise ContractError(f"{path.name}: expected a non-empty list")
    out, seen = [], set()
    for i, q in enumerate(raw):
        w = f"questions[{i}]"
        if not isinstance(q, dict):
            raise ContractError(f"{w}: must be an object")
        qid = _str(q.get("question_id"), w + ".question_id", False)
        if qid in seen:
            raise ContractError(f"{w}: duplicate question_id '{qid}'")
        seen.add(qid)
        audience = q.get("audience")
        if not isinstance(audience, list) or not all(isinstance(a, str) for a in audience):
            raise ContractError(f"{w}.audience: expected list of country codes")
        facts = q.get("facts")
        if not isinstance(facts, list) or not facts:
            raise ContractError(f"{w}.facts: expected a non-empty list")
        nf = []
        for j, f in enumerate(facts):
            fw = f"{w}.facts[{j}]"
            if not isinstance(f, dict):
                raise ContractError(f"{fw}: must be an object")
            if f.get("type") not in ("number", "keyword", "yesno"):
                raise ContractError(f"{fw}.type: expected number|keyword|yesno")
            if "value" not in f:
                raise ContractError(f"{fw}.value: missing")
            accept = f.get("accept", [])
            if not isinstance(accept, list) or not all(isinstance(a, str) for a in accept):
                raise ContractError(f"{fw}.accept: expected list of strings")
            nf.append({"type": f["type"], "value": f["value"], "accept": accept})
        out.append({
            "question_id": qid,
            "audience": list(audience),
            "intent_en": _str(q.get("intent_en"), w + ".intent_en", False),
            "facts": nf,
            "source_url": _str(q.get("source_url", ""), w + ".source_url"),
        })
    return out


def snippet(text, limit=SNIPPET_MAX):
    """First <= limit chars of a persona description, cut on a word boundary."""
    flat = " ".join(str(text or "").split())
    if len(flat) <= limit:
        return flat
    cut = flat[: limit - 1]
    sp = cut.rfind(" ")
    if sp > limit // 2:
        cut = cut[:sp]
    return cut.rstrip(" ,;:") + "…"


def load_personas(personas_dir):
    """Return ((country, pid) -> {age_band, education}) and ({pid -> persona card}) from personas/out/*.jsonl."""
    personas_dir = Path(personas_dir)
    if not personas_dir.is_dir():
        raise ContractError(f"missing personas directory: {personas_dir.name}")
    index, cards = {}, {}
    # Only the persona files; personas/out also holds requests_*.jsonl with the same pids.
    files = [personas_dir / f"{c}.jsonl" for c in ("US", "DE", "KR")]
    missing = [p.name for p in files if not p.is_file()]
    if missing:
        raise ContractError("missing persona file(s): " + ", ".join(missing))
    for path in files:
        with open(path, encoding="utf-8") as fh:
            for ln, line in enumerate(fh, 1):
                line = line.strip()
                if not line:
                    continue
                try:
                    row = json.loads(line)
                except json.JSONDecodeError as e:
                    raise ContractError(f"{path.name}:{ln}: invalid JSON: {e}")
                if not isinstance(row, dict) or not row.get("pid") or not row.get("country"):
                    raise ContractError(f"{path.name}:{ln}: persona needs pid and country")
                pid, country = str(row["pid"]), str(row["country"])
                index[(country, pid)] = {
                    "age_band": row.get("age_band"),
                    "education": row.get("education"),
                }
                cards[pid] = {
                    "age": row.get("age"),
                    "sex": row.get("sex"),
                    "education": row.get("education"),
                    "occupation": row.get("occupation"),
                    "region": row.get("region"),
                    "persona_snippet": snippet(row.get("persona_text", "")),
                }
    return index, cards


def enrich(conversations, personas):
    joined = 0
    for c in conversations:
        if "age_band" in c and "education" in c:
            continue
        p = personas.get((c["country"], c["pid"]))
        if not p:
            continue
        for k in ("age_band", "education"):
            if k not in c and isinstance(p.get(k), str) and p[k]:
                c[k] = p[k]
        joined += 1
    return joined


def build(results_dir, questions_path, personas_dir):
    results_dir = Path(results_dir)
    questions = load_questions(questions_path)
    personas, cards = load_personas(personas_dir)
    audit, missing_modes = {}, []
    for mode in MODES:
        path = results_dir / f"audit_{mode}.json"
        if not path.is_file():
            missing_modes.append(path.name)
            continue
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except json.JSONDecodeError as e:
            raise ContractError(f"{path.name}: invalid JSON: {e}")
        data = validate_mode(mode, raw)
        data["meta"]["persona_join"] = enrich(data["conversations"], personas)
        audit[mode] = data
    if missing_modes:
        raise ContractError("missing result file(s): " + ", ".join(missing_modes))
    return audit, questions, cards


def _step(obj):
    """Normalize one realism step {auc, ci95, n_real, n_syn}; None when unusable."""
    if not isinstance(obj, dict):
        return None
    auc = obj.get("auc")
    if isinstance(auc, bool) or not isinstance(auc, (int, float)):
        return None
    ci = obj.get("ci95")
    if not (isinstance(ci, list) and len(ci) == 2 and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in ci)):
        ci = [auc, auc]
    def _int(v):
        try:
            return int(v)
        except (TypeError, ValueError):
            return 0
    return {"auc": float(auc), "ci95": [float(ci[0]), float(ci[1])], "n_real": _int(obj.get("n_real")), "n_syn": _int(obj.get("n_syn"))}


def _load_json(path):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def load_realism_ladder(realism_dir, audit):
    """Per-country realism ladder: general (audit realism), matched (realism_v2), fewshot (realism_v3).
    Missing files or fields are tolerated; a step is omitted when its AUC is absent."""
    realism_dir = Path(realism_dir)
    v2 = _load_json(realism_dir / "realism_v2.json")
    v3 = _load_json(realism_dir / "realism_v3.json")
    general_src = (audit.get("baseline") or {}).get("realism") or {}
    countries = []
    for c in ("US", "DE", "KR"):
        if c in general_src or c in v2 or c in v3:
            countries.append(c)
    for src in (general_src, v2, v3):
        if isinstance(src, dict):
            for c in src:
                if c not in countries:
                    countries.append(c)
    ladder = {}
    for c in countries:
        m, f = v2.get(c) if isinstance(v2.get(c), dict) else {}, v3.get(c) if isinstance(v3.get(c), dict) else {}
        steps = {
            "general": _step(general_src.get(c)),
            "matched": _step(m.get("matched_topic_auc_after") or m.get("matched_topic_auc_before")),
            "fewshot": _step(f.get("heldout_auc")),
        }
        entry = {k: v for k, v in steps.items() if v}
        if entry:
            ladder[c] = entry
    return ladder


def write_js(audit, questions, cards, out_path, ladder=None):
    def dump(v):
        return json.dumps(v, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")

    js = (
        "// Generated by dashboard/v2/build_data.py from results/audit_*.json - do not edit by hand.\n"
        f"window.AUDIT = {dump(audit)};\n"
        "window.AUDIT_MOCK = false;\n"
        f"window.QUESTIONS = {dump(questions)};\n"
        f"window.PERSONAS = {dump(cards)};\n"
        f"window.REALISM_LADDER = {dump(ladder or {})};\n"
    )
    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(js, encoding="utf-8")
    return len(js)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--results-dir", default=str(ROOT / "results"))
    ap.add_argument("--questions", default=str(ROOT / "app" / "questions.json"))
    ap.add_argument("--personas-dir", default=str(ROOT / "personas" / "out"))
    ap.add_argument("--out", default=str(HERE / "data.js"))
    ap.add_argument("--realism-dir", default=str(ROOT / "realism"))
    args = ap.parse_args(argv)
    try:
        audit, questions, cards = build(args.results_dir, args.questions, args.personas_dir)
    except ContractError as e:
        print(f"build_data.py: {e}", file=sys.stderr)
        return 1
    ladder = load_realism_ladder(args.realism_dir, audit)
    size = write_js(audit, questions, cards, args.out, ladder)
    for mode in MODES:
        a = audit[mode]
        print(f"{mode}: {len(a['groups'])} groups, {len(a['conversations'])} conversations, "
              f"{len(a['realism'])} realism entries, persona_join={a['meta']['persona_join']}")
    print(f"questions: {len(questions)}, personas: {len(cards)}")
    print("realism ladder: " + ", ".join(f"{c}={'/'.join(ladder[c])}" for c in ladder))
    print(f"wrote {args.out} ({size:,} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
