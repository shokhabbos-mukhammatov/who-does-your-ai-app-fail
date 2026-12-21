"""Style-knob tuning against the realism gate. For each country, generate a small subset per setting with
personas/generate.py (outputs redirected into results/tune/), score held-IN AUC, pick the setting closest
to 0.5, regenerate all of that country's requests into results/requests_tuned_{c}.jsonl, and report
held-OUT AUC before vs after -> results/tuning.json. personas/out is never written."""
import json, shutil, subprocess, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from realism.gate import auc  # noqa: E402

RES = ROOT / "results"
PY = str(ROOT / ".venv" / "Scripts" / "python")
SUBSET = 80
GRID = {  # formality, typo_rate, length, code_mix
    "default": (0.5, 0.15, 0.4, 0.3),
    "short_neutral": (0.4, 0.3, 0.15, 0.3),
    "short_casual": (0.2, 0.4, 0.1, 0.3),
    "terse_sloppy": (0.05, 0.6, 0.0, 0.5),
}


def gen(country, setting, out_dir, limit):
    f, t, l, cm = GRID[setting]
    out_dir.mkdir(parents=True, exist_ok=True)
    cmd = [PY, str(ROOT / "personas/generate.py"), "--countries", country, "--personas-dir", str(ROOT / "personas/out"),
           "--out-dir", str(out_dir), "--formality", str(f), "--typo-rate", str(t), "--length", str(l), "--code-mix", str(cm)]
    if limit:
        cmd += ["--limit", str(limit)]
    subprocess.run(cmd, check=True, capture_output=True, cwd=ROOT)
    path = out_dir / f"requests_{country}.jsonl"
    return path, [json.loads(x)["text"] for x in open(path, encoding="utf-8") if x.strip()]


def main():
    countries = sys.argv[1].split(",") if len(sys.argv) > 1 else ["US", "DE", "KR"]
    res = {"grid": {}, "chosen": {}, "subset_per_setting": SUBSET}
    for c in countries:
        res["grid"][c] = {}
        for s in GRID:
            _, texts = gen(c, s, RES / "tune" / s, SUBSET)
            a = auc(texts, c, split="heldin")
            res["grid"][c][s] = {"knobs": dict(zip(["formality", "typo_rate", "length", "code_mix"], GRID[s])),
                                 "heldin_auc": a["auc"], "ci95": a["ci95"], "n": a["n_syn"],
                                 "median_chars": sorted(map(len, texts))[len(texts) // 2]}
            print(c, s, res["grid"][c][s], flush=True)
        best = min(res["grid"][c], key=lambda s: abs(res["grid"][c][s]["heldin_auc"] - 0.5))
        path, texts = gen(c, best, RES / "tune" / f"full_{best}", 0)
        shutil.copy(path, RES / f"requests_tuned_{c}.jsonl")
        before = auc([json.loads(x)["text"] for x in open(ROOT / f"personas/out/requests_{c}.jsonl", encoding="utf-8")], c)
        after = auc(texts, c)
        res["chosen"][c] = {"setting": best, "heldin_auc": res["grid"][c][best]["heldin_auc"],
                            "heldout_before": before, "heldout_after": after, "n_tuned": len(texts)}
        print(c, "chosen", res["chosen"][c], flush=True)
        (RES / "tuning.json").write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
