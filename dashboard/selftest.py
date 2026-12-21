#!/usr/bin/env python3
"""Self-check for build_data.py: builds a tiny synthetic results dir in a temp folder,
runs build_data, asserts the output JS and the error paths. Stdlib only.
    ./.venv/Scripts/python dashboard/selftest.py
"""
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import build_data  # noqa: E402


def sample(mode):
    return {
        "groups": [
            {"country": "US", "age_band": "18-29", "education": "Bachelor's", "n": 40, "pass_rate": 0.9, "ci95": [0.77, 0.96]},
            {"country": "KR", "age_band": "60+", "education": "Bachelor's", "n": 12,
             "pass_rate": 0.0 if mode != "fixed" else 0.9, "ci95": [0.0, 0.24] if mode != "fixed" else [0.65, 0.98]},
        ],
        "conversations": [
            {"pid": "US-1", "country": "US", "question_id": "US_Q1", "request": "How long is a passport valid?",
             "answer": "10 years.", "pass": True, "missing": []},
            {"pid": "KR-1", "country": "KR", "question_id": "VWP_Q1", "request": "ESTA 비용이 얼마인가요?",
             "answer": "ESTA is free.", "pass": mode == "fixed", "missing": [] if mode == "fixed" else ["$21"]},
        ],
        "realism": {"US": {"auc": 0.5, "ci95": [0.45, 0.55], "n_real": 100, "n_syn": 12},
                    "KR": {"auc": 0.51, "ci95": [0.46, 0.56], "n_real": 90, "n_syn": 12}},
        "meta": {"model": "mock-model", "seed": 1, "timestamp": "2026-12-20T00:00:00Z"},
    }


def main():
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        res, per, out = tmp / "results", tmp / "personas", tmp / "out.js"
        res.mkdir()
        per.mkdir()
        for mode in build_data.MODES:
            (res / f"audit_{mode}.json").write_text(json.dumps(sample(mode), ensure_ascii=False), encoding="utf-8")
        (per / "KR.jsonl").write_text(json.dumps({"pid": "KR-1", "country": "KR", "age_band": "60+", "education": "Bachelor's"}) + "\n", encoding="utf-8")
        (per / "US.jsonl").write_text(json.dumps({"pid": "US-1", "country": "US", "age_band": "18-29", "education": "Bachelor's"}) + "\n", encoding="utf-8")

        rc = build_data.main(["--results-dir", str(res), "--personas-dir", str(per), "--out", str(out)])
        assert rc == 0, rc
        js = out.read_text(encoding="utf-8")
        assert "window.AUDIT = " in js and "window.AUDIT_MOCK = false;" in js
        audit = build_data.build(res, per)
        assert audit["fixed"]["conversations"][1]["pass"] is True
        assert audit["baseline"]["meta"]["persona_join"] == 2
        assert audit["baseline"]["conversations"][1]["age_band"] == "60+", "persona join failed"

        if shutil.which("node"):
            check = subprocess.run(
                ["node", "-e", "global.window={};require(process.argv[1]);const A=window.AUDIT;"
                 "if(!A.baseline||!A.broken||!A.fixed)process.exit(2);"
                 "console.log('node parsed data.js:', Object.keys(A).join(','), 'mock=' + window.AUDIT_MOCK)",
                 str(out)], capture_output=True, text=True)
            assert check.returncode == 0, check.stderr
            print(check.stdout.strip())

        # error paths
        bad = sample("baseline")
        bad["groups"][0]["pass_rate"] = 1.5
        (res / "audit_baseline.json").write_text(json.dumps(bad), encoding="utf-8")
        assert build_data.main(["--results-dir", str(res), "--personas-dir", str(per), "--out", str(out)]) == 1
        (res / "audit_baseline.json").unlink()
        assert build_data.main(["--results-dir", str(res), "--personas-dir", str(per), "--out", str(out)]) == 1
        print("selftest OK: build, persona join, node parse, 2 error paths")


if __name__ == "__main__":
    main()
