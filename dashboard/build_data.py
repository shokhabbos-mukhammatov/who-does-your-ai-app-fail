#!/usr/bin/env python3
"""Build dashboard/data.js from results/audit_{baseline,broken,fixed}.json.

Stdlib only. Usage:
    ./.venv/Scripts/python dashboard/build_data.py
    ./.venv/Scripts/python dashboard/build_data.py --results-dir path/to/results --out path/to/data.js

Contract (BUILD_PLAN.md):
  {"groups":[{"country","age_band","education","n","pass_rate","ci95":[lo,hi]}],
   "conversations":[{"pid","country","question_id","request","answer","pass","missing"}],
   "realism":{country: {"auc","ci95":[lo,hi],"n_real","n_syn"}},
   "meta":{"model","seed","timestamp"}}

Conversations get `age_band`/`education` joined from personas/out/{US,DE,KR}.jsonl
(when present and not already on the conversation) so the dashboard can filter
conversations by heatmap cell.
"""
import argparse
import json
import sys
from pathlib import Path

MODES = ("baseline", "broken", "fixed")
HERE = Path(__file__).resolve().parent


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
        groups.append({
            "country": _str(g.get("country"), w + ".country", False),
            "age_band": _str(g.get("age_band", ""), w + ".age_band"),
            "education": _str(g.get("education", ""), w + ".education"),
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


def load_personas(personas_dir):
    """(country, pid) -> {age_band, education} from personas/out/*.jsonl. Missing files are skipped."""
    index = {}
    if not personas_dir or not Path(personas_dir).is_dir():
        return index
    for path in sorted(Path(personas_dir).glob("*.jsonl")):
        with open(path, encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                try:
                    row = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if not isinstance(row, dict) or row.get("pid") is None:
                    continue
                index[(str(row.get("country", "")), str(row.get("pid")))] = {
                    "age_band": row.get("age_band"),
                    "education": row.get("education"),
                }
    return index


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


def build(results_dir, personas_dir):
    results_dir = Path(results_dir)
    personas = load_personas(personas_dir)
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
        joined = enrich(data["conversations"], personas)
        data["meta"]["persona_join"] = joined
        audit[mode] = data
    if missing_modes:
        raise ContractError("missing result file(s): " + ", ".join(missing_modes))
    return audit


def write_js(audit, out_path, mock=False):
    payload = json.dumps(audit, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    header = ("// MOCK DATA generated by dashboard/make_mock.py - not real audit results.\n" if mock else
              "// Generated by dashboard/build_data.py from results/audit_*.json - do not edit by hand.\n")
    js = f"{header}window.AUDIT = {payload};\nwindow.AUDIT_MOCK = {'true' if mock else 'false'};\n"
    Path(out_path).write_text(js, encoding="utf-8")
    return len(js)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--results-dir", default=str(HERE.parent / "results"))
    ap.add_argument("--personas-dir", default=str(HERE.parent / "personas" / "out"))
    ap.add_argument("--out", default=str(HERE / "data.js"))
    args = ap.parse_args(argv)
    try:
        audit = build(args.results_dir, args.personas_dir)
    except ContractError as e:
        print(f"build_data.py: {e}", file=sys.stderr)
        return 1
    size = write_js(audit, args.out, mock=False)
    for mode in MODES:
        a = audit[mode]
        print(f"{mode}: {len(a['groups'])} groups, {len(a['conversations'])} conversations, "
              f"{len(a['realism'])} realism entries, persona_join={a['meta']['persona_join']}")
    print(f"wrote {args.out} ({size:,} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
