"""Held-out realism AUC of the persona requests per country (realism/gate.py) -> results/realism.json,
and injects it into the realism field of every existing results/audit_*.json."""
import json, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from realism.gate import auc  # noqa: E402

RES = ROOT / "results"


def texts(path):
    return [json.loads(l)["text"] for l in open(path, encoding="utf-8") if l.strip()]


if __name__ == "__main__":
    out = {}
    for c in ["US", "DE", "KR"]:
        r = auc(texts(ROOT / f"personas/out/requests_{c}.jsonl"), c, split="heldout")
        out[c] = {**r, "split": "heldout", "source": f"personas/out/requests_{c}.jsonl"}
        print(c, out[c])
    RES.mkdir(exist_ok=True)
    (RES / "realism.json").write_text(json.dumps(out, indent=1), encoding="utf-8")
    for p in RES.glob("audit_*.json"):
        d = json.loads(p.read_text(encoding="utf-8"))
        d["realism"] = out
        p.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
        print("updated", p.name)
