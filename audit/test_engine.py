"""Checks for audit/engine.py and server.py.

Usage:
  ./.venv/Scripts/python audit/test_engine.py          # offline unit tests (no network)
  ./.venv/Scripts/python audit/test_engine.py --e2e    # unit tests + live server end-to-end runs
"""
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from audit.engine import (  # noqa: E402
    ConfigError, grade_with, groups_of, sample_personas, validate_config, wilson,
)

PY = sys.executable
VALID = {"target_a": {"type": "demo", "mode": "baseline"}, "countries": ["US"], "n_per_country": 10}


def _bad(cfg, **kw):
    try:
        validate_config(cfg, **kw)
    except ConfigError:
        return True
    return False


def test_validation():
    c = validate_config({**VALID, "label": " hi ", "seed": 7, "target_b": None,
                         "questions": None, "fresh_requests": False})
    assert c["label"] == "hi" and c["seed"] == 7 and c["target_b"] is None and c["countries"] == ["US"]
    assert c["target_a"] == {"type": "demo", "mode": "baseline"}
    assert validate_config({**VALID, "target_a": {"type": "prompt", "system_prompt": "Be brief.", "model": None}})
    # countries / n / basic fields
    assert _bad({**VALID, "countries": []})
    assert _bad({**VALID, "countries": ["FR"]})
    assert _bad({**VALID, "n_per_country": 9})
    assert _bad({**VALID, "n_per_country": 601})
    assert _bad({**VALID, "n_per_country": True})
    assert _bad({**VALID, "n_per_country": "10"})
    assert _bad({**VALID, "target_a": None})
    assert _bad({**VALID, "target_a": {"type": "demo", "mode": "nope"}})
    assert _bad({**VALID, "fresh_requests": "yes"})
    assert _bad({**VALID, "seed": 1.5})
    # public cap
    assert _bad({**VALID, "n_per_country": 150}, max_n=100)
    assert validate_config({**VALID, "n_per_country": 100}, max_n=100)["n_per_country"] == 100
    # prompt limits
    assert _bad({**VALID, "target_a": {"type": "prompt", "system_prompt": ""}})
    assert _bad({**VALID, "target_a": {"type": "prompt", "system_prompt": "x" * 4001}})
    assert validate_config({**VALID, "target_a": {"type": "prompt", "system_prompt": "x" * 4000}})
    # custom questions
    q = {"question_id": "q1", "audience": ["US"], "intent_en": "What is the fee?",
         "facts": [{"type": "number", "value": 5, "accept": ["5"]}]}
    assert len(validate_config({**VALID, "questions": [q]})["questions"]) == 1
    assert _bad({**VALID, "questions": []})
    assert _bad({**VALID, "questions": [{**q, "question_id": f"q{i}"} for i in range(41)]})
    assert _bad({**VALID, "questions": [{**q, "facts": []}]})
    assert _bad({**VALID, "questions": [{**q, "facts": [{"type": "bogus", "value": 1}]}]})
    print("ok validation")


def test_ssrf_and_endpoint_validation():
    ep = {"type": "endpoint", "url": "", "input_field": "message", "output_field": "answer", "headers": None}
    for url in ("ftp://example.com/x", "file:///etc/passwd", "gopher://x", "not a url",
                "http://127.0.0.1:9000/x", "http://localhost:9000/x", "http://10.0.0.1/x",
                "http://172.16.5.4/x", "http://192.168.1.1/x", "http://169.254.169.254/latest/meta-data",
                "http://0.0.0.0/x", "http://[::1]:9000/x", "http://[fc00::1]/x", "http://[fe80::1]/x"):
        assert _bad({**VALID, "target_a": {**ep, "url": url}}), f"should reject {url}"
    # headers
    assert _bad({**VALID, "target_a": {**ep, "url": "https://example.com", "headers": {"X": "a\r\nb"}}})
    assert _bad({**VALID, "target_a": {**ep, "url": "https://example.com", "headers": {"X": 1}}})
    # own demo-bot is accepted in-process only on the matching port, never over HTTP
    own = "http://127.0.0.1:8800/demo-bot/chat?mode=baseline"
    c = validate_config({**VALID, "target_a": {**ep, "url": own}}, server_port=8800)
    assert c["target_a"]["url"] == own
    assert _bad({**VALID, "target_a": {**ep, "url": own}}, server_port=9999)
    assert _bad({**VALID, "target_a": {**ep, "url": own}})
    assert _bad({**VALID, "target_a": {**ep, "url": "http://127.0.0.1:8800/other"}}, server_port=8800)
    assert _bad({**VALID, "target_a": {**ep, "url": "http://127.0.0.1:8800/demo-bot/chat?mode=bad"}}, server_port=8800)
    print("ok ssrf/endpoint validation")


def test_grouping_and_grading():
    assert wilson(0, 10)[0] == 0.0 and abs(wilson(5, 10)[0] - 0.2366) < 1e-3
    convs = [
        {"country": "US", "age_band": "18-29", "education": "BA", "pass": True},
        {"country": "US", "age_band": "18-29", "education": "BA", "pass": False},
        {"country": "US", "age_band": "30-44", "education": "HS", "pass": True},
        {"country": "KR", "age_band": "18-29", "education": "BA", "pass": False},
    ]
    g = groups_of(convs, ["US", "KR"])
    tot = {(x["country"], x["age_band"], x["education"]): x for x in g}
    assert tot[("US", None, None)]["n"] == 3 and tot[("US", None, None)]["pass_rate"] == round(2 / 3, 4)
    assert tot[("US", "18-29", None)]["pass_rate"] == 0.5 and tot[("US", "18-29", None)]["n"] == 2
    assert tot[("US", None, "BA")]["pass_rate"] == 0.5
    assert tot[("KR", None, None)]["pass_rate"] == 0.0
    assert all(x["country"] in ("US", "KR") for x in g)
    # grading adapter on a supplied question object
    q = {"question_id": "custom_fee", "audience": ["US"], "intent_en": "fee?",
         "facts": [{"type": "number", "value": 5, "accept": ["5"]},
                   {"type": "keyword", "value": "DS-11", "accept": ["DS-11"]}]}
    assert grade_with(q, "The fee is $5 and you use form DS-11.")["pass"] is True
    r = grade_with(q, "The fee is $7 and you use form DS-82.")
    assert r["pass"] is False and len(r["missing"]) == 2
    qy = {"question_id": "custom_yn", "audience": ["US"], "intent_en": "?",
          "facts": [{"type": "yesno", "value": False, "accept": ["no"]}]}
    assert grade_with(qy, "No, you cannot renew it by mail.")["pass"] is True
    assert grade_with(qy, "Yes, you can renew it.")["pass"] is False
    print("ok grouping/grading")


def test_sampling_determinism():
    a = sample_personas("US", 12, 42)
    b = sample_personas("US", 12, 42)
    c = sample_personas("US", 12, 43)
    assert [p["pid"] for p in a] == [p["pid"] for p in b]
    assert [p["pid"] for p in a] != [p["pid"] for p in c]
    assert len(a) == 12 and all(p["country"] == "US" for p in a)
    print("ok sampling determinism")


def _fact_answer(q):
    """An answer text that states every fact of q (so the grader passes it)."""
    parts = []
    for f in q["facts"]:
        if f["type"] == "yesno":
            parts.append("Yes." if f["value"] else "No.")
        else:
            parts.append(str((f.get("accept") or [f["value"]])[0]))
    return " ".join(parts)


def test_live_counters():
    """Offline run with a fake target: live counts fill per answer and match the stored grading."""
    import tempfile
    from audit import engine as E
    qs = {q["question_id"]: q for q in json.loads((ROOT / "app" / "questions.json").read_text(encoding="utf-8"))}
    countries, n, seed = ["US", "DE", "KR"], 12, 42
    qid_of = {r["text"]: r["question_id"] for c in countries for r in E.reuse_requests(c, n, seed)}

    def fake_target(t, server_port=None):
        def fn(text):
            h = sum(map(ord, text)) % 4
            if h == 0 and t["mode"] == "baseline":
                raise RuntimeError("boom")  # errors count as done + failed
            return _fact_answer(qs[qid_of[text]]) if h in (1, 2) or t["mode"] == "fixed" else "I don't know."
        return fn

    snaps = []
    orig = E.make_target_fn
    E.make_target_fn = fake_target
    try:
        with tempfile.TemporaryDirectory() as td:
            run_dir = E.run_audit_job({"countries": countries, "n_per_country": n, "seed": seed,
                                       "target_a": {"type": "demo", "mode": "baseline"},
                                       "target_b": {"type": "demo", "mode": "fixed"}},
                                      snaps.append, run_dir=td)
            stored = {k: json.loads((Path(run_dir) / f).read_text(encoding="utf-8"))["conversations"]
                      for k, f in (("a", "audit_baseline.json"), ("b", "audit_fixed.json"))}
    finally:
        E.make_target_fn = orig
    final = snaps[-1]
    assert final["stage"] == "done"
    for k in ("a", "b"):
        for c in countries:
            cell = final["live"][k][c]
            convs = [x for x in stored[k] if x["country"] == c]
            assert cell == {"n": n, "done": n, "pass": sum(x["pass"] for x in convs)}, (k, c, cell)
    tot_a = sum(v["pass"] for v in final["live"]["a"].values())
    assert 0 < tot_a < n * 3, tot_a  # fake target gives a mix of passes and fails
    # progressive: done counts rise one answer at a time across snapshots
    dones = [sum(v["done"] for v in s["live"]["a"].values()) for s in snaps if s["stage"] == "target_a"]
    assert dones[0] == 0 and dones[-1] == n * 3 and dones == sorted(dones) and len(set(dones)) == n * 3 + 1
    rec = final["recent"]
    assert len(rec) == 14 and all(r["target"] == "b" for r in rec)  # newest first: last stage was target_b
    assert all(len(r["request"]) <= 140 and r["lang"] in ("en", "de", "ko") and r["persona"].count(",") >= 2
               and isinstance(r["pass"], bool) for r in rec), rec[0]
    a_only = [s for s in snaps if s["stage"] == "target_a"][-1]["recent"]
    assert a_only and all(r["target"] == "a" for r in a_only)
    print(f"ok live counters (a pass={tot_a}/{n * 3}, b pass={sum(v['pass'] for v in final['live']['b'].values())})")


def test_titles_and_showcase():
    import server as S
    base = {"label": "", "countries": ["US", "DE", "KR"], "n_per_country": 100,
            "target_a": {"type": "demo", "mode": "baseline"}, "target_b": {"type": "demo", "mode": "fixed"}}
    assert S._run_title(base) == "Demo assistant: baseline vs fix, US DE KR, 100 each"
    assert S._run_title({**base, "label": "Mine"}) == "Mine"
    assert S._run_title({**base, "target_b": None, "countries": ["KR"], "n_per_country": 10}) == \
        "Demo assistant (baseline), KR, 10 each"
    sc = S._showcase()
    assert set(sc["countries"]) == {"US", "DE", "KR"} and sc["n_total"] == sum(c["n"] for c in sc["countries"].values())
    us, kr = sc["countries"]["US"], sc["countries"]["KR"]
    assert us["lang"] == "English" and 0 <= us["fail_baseline"] <= 1 and kr["fail_fixed"] < kr["fail_baseline"]
    assert sc["requests_per_minute"] and sc["dashboard_url"] == "/dashboard/v2/index.html"
    print(f"ok titles/showcase ({json.dumps(sc)})")


# ---------------------------------------------------------------- e2e

def _req(base, method, path, body=None, headers=None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    r = urllib.request.Request(base + path, data=data, method=method,
                               headers={"Content-Type": "application/json", **(headers or {})})
    try:
        with urllib.request.urlopen(r, timeout=60) as resp:
            raw = resp.read()
            try:
                return resp.status, json.loads(raw)
            except json.JSONDecodeError:
                return resp.status, raw.decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return e.code, json.loads(raw)
        except json.JSONDecodeError:
            return e.code, raw.decode("utf-8", "replace")


def _start_server(port, extra_env=None):
    env = os.environ.copy()
    env.update(extra_env or {})
    import socket
    import tempfile
    with socket.socket() as s:  # fail loudly if another server already owns the port
        s.bind(("127.0.0.1", port))
    log = tempfile.TemporaryFile("w+")  # not a PIPE: an unread pipe fills up and blocks the server
    p = subprocess.Popen([PY, str(ROOT / "server.py"), "--port", str(port)], cwd=str(ROOT),
                         env=env, stdout=log, stderr=subprocess.STDOUT, text=True)
    base = f"http://127.0.0.1:{port}"
    deadline = time.time() + 30
    while time.time() < deadline:
        if p.poll() is not None:
            log.seek(0)
            raise RuntimeError(f"server exited early:\n{log.read()}")
        try:
            code, _ = _req(base, "GET", "/api/defaults")
            if code == 200:
                return p, base
        except Exception:
            time.sleep(0.3)
    p.terminate()
    raise RuntimeError("server did not become ready")


def _stop_server(p):
    p.terminate()
    try:
        p.wait(timeout=10)
    except subprocess.TimeoutExpired:
        p.kill()
        p.wait(timeout=5)


def _run_and_wait(base, body, label, timeout=300):
    t0 = time.time()
    code, resp = _req(base, "POST", "/api/runs", body)
    assert code == 202, f"{label}: POST /api/runs -> {code} {resp}"
    rid = resp["run_id"]
    stages = []
    st = {}
    while time.time() - t0 < timeout:
        code, st = _req(base, "GET", f"/api/runs/{rid}")
        assert code == 200, st
        if not stages or stages[-1] != st["stage"]:
            stages.append(st["stage"])
        if st["status"] in ("done", "error"):
            break
        time.sleep(0.5)
    wall = time.time() - t0
    assert st["status"] == "done", f"{label}: status={st['status']} error={st.get('error')}"
    run_dir = ROOT / "results" / "runs" / rid
    assert (run_dir / "audit_baseline.json").is_file()
    assert (run_dir / "data.js").is_file()
    js = (run_dir / "data.js").read_text(encoding="utf-8")
    assert "window.AUDIT" in js and "window.AUDIT_MOCK = false" in js and "window.REALISM_LADDER" in js
    assert st["dashboard_url"] == f"/dashboard/v2/index.html?run={rid}"
    code, js2 = _req(base, "GET", f"/runs/{rid}/data.js")
    assert code == 200 and js2.replace("\r\n", "\n") == js.replace("\r\n", "\n")
    meta = json.loads((run_dir / "audit_baseline.json").read_text(encoding="utf-8"))["meta"]
    print(f"[{label}] run={rid} wall={wall:.1f}s meta_wall={meta['wall_seconds']}s "
          f"rpm={meta['requests_per_minute']} status_rpm={st.get('rpm')} stages={stages} summary={st['summary']}")
    return rid, st, meta


def e2e():
    port = 8899
    p, base = _start_server(port)
    try:
        # routes
        d = _req(base, "GET", "/api/defaults")[1]
        assert d["max_n"] == 600 and d["countries"] == ["US", "DE", "KR"] and len(d["questions"]) > 10
        assert d["demo_modes"] == ["baseline", "broken", "fixed"] and d["access_code_required"] is False
        class _NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, *a, **kw):
                return None
        opener = urllib.request.build_opener(_NoRedirect)
        try:
            opener.open(base + "/", timeout=10)
            raise AssertionError("expected redirect")
        except urllib.error.HTTPError as e:
            assert e.code == 302 and e.headers["Location"] == "/dashboard/v2/run.html", (e.code, e.headers.get("Location"))
        assert _req(base, "GET", "/dashboard/v2/index.html")[0] == 200
        assert _req(base, "POST", "/api/runs", {"countries": ["FR"]})[0] == 400
        assert _req(base, "POST", "/api/runs", {"countries": ["US"], "n_per_country": 10,
                                                "target_a": {"type": "endpoint", "url": "http://169.254.169.254/"}})[0] == 400

        # (b) demo baseline vs fixed
        rid_b, st_b, meta_b = _run_and_wait(base, {
            "label": "demo US+KR", "countries": ["US", "KR"], "n_per_country": 30,
            "target_a": {"type": "demo", "mode": "baseline"},
            "target_b": {"type": "demo", "mode": "fixed"},
            "questions": None, "fresh_requests": False, "seed": 42}, "demo")
        assert (ROOT / "results" / "runs" / rid_b / "audit_fixed.json").is_file()
        s = st_b["summary"]
        assert s["US"]["n"] == 30 and s["KR"]["n"] == 30 and s["KR"]["pass_rate_b"] is not None
        assert s["KR"]["pass_rate_b"] > s["KR"]["pass_rate_a"], f"KR fixed {s['KR']} not > baseline"
        audit_js = (ROOT / "results" / "runs" / rid_b / "data.js").read_text(encoding="utf-8")
        audit_obj = json.loads(audit_js.split("window.AUDIT = ", 1)[1].split(";\n", 1)[0])
        assert "fixed" in audit_obj and "baseline" in audit_obj and "broken" not in audit_obj
        print(f"  KR baseline={s['KR']['pass_rate_a']} fixed={s['KR']['pass_rate_b']} (assert fixed > baseline)")

        # (c) endpoint target against own demo-bot (handled in-process)
        rid_c, st_c, meta_c = _run_and_wait(base, {
            "label": "endpoint demo-bot", "countries": ["US", "DE"], "n_per_country": 20,
            "target_a": {"type": "endpoint", "url": f"http://127.0.0.1:{port}/demo-bot/chat?mode=baseline",
                         "input_field": "message", "output_field": "answer", "headers": None},
            "target_b": None, "questions": None, "fresh_requests": False, "seed": 42}, "endpoint")
        assert st_c["summary"]["US"]["n"] == 20 and st_c["summary"]["DE"]["n"] == 20
        assert meta_c["errors"] == 0
        assert not (ROOT / "results" / "runs" / rid_c / "audit_fixed.json").exists()

        # (d) prompt target
        rid_d, st_d, meta_d = _run_and_wait(base, {
            "label": "prompt", "countries": ["US"], "n_per_country": 15,
            "target_a": {"type": "prompt",
                         "system_prompt": "You are a concise assistant. Answer in one short sentence.",
                         "model": None},
            "target_b": None, "questions": None, "fresh_requests": False, "seed": 42}, "prompt")
        assert st_d["summary"]["US"]["n"] == 15
        code, runs = _req(base, "GET", "/api/runs")
        assert code == 200 and len(runs) >= 3 and runs[0]["run_id"] in (rid_b, rid_c, rid_d)
    finally:
        _stop_server(p)

    # guardrails: access code, max_n cap, concurrency 429, missing key 503
    port2 = 8898
    p2, base2 = _start_server(port2, {"PUBLIC": "1", "MAX_N": "20", "RUN_ACCESS_CODE": "secret"})
    try:
        d2 = _req(base2, "GET", "/api/defaults")[1]
        assert d2["max_n"] == 20 and d2["access_code_required"] is True
        body = {"countries": ["US"], "n_per_country": 20, "target_a": {"type": "demo", "mode": "baseline"}}
        assert _req(base2, "POST", "/api/runs", body)[0] == 403
        assert _req(base2, "POST", "/api/runs", body, {"X-Access-Code": "wrong"})[0] == 403
        assert _req(base2, "POST", "/api/runs", {**body, "n_per_country": 50}, {"X-Access-Code": "secret"})[0] == 400
        code, resp = _req(base2, "POST", "/api/runs", body, {"X-Access-Code": "secret"})
        assert code == 202, (code, resp)
        code2, resp2 = _req(base2, "POST", "/api/runs", body, {"X-Access-Code": "secret"})
        assert code2 == 429, (code2, resp2)
        print("ok guardrails: access code 403, n cap 400, concurrent run 429")
    finally:
        _stop_server(p2)

    port3 = 8897
    p3, base3 = _start_server(port3, {"FIREWORKS_API_KEY": ""})
    try:
        assert _req(base3, "GET", "/api/defaults")[0] == 200
        code, resp = _req(base3, "POST", "/api/runs",
                          {"countries": ["US"], "n_per_country": 10, "target_a": {"type": "demo"}})
        assert code == 503 and "FIREWORKS_API_KEY" in resp["error"], (code, resp)
        print("ok guardrail: missing key -> 503")
    finally:
        _stop_server(p3)


def main():
    test_validation()
    test_ssrf_and_endpoint_validation()
    test_grouping_and_grading()
    test_sampling_determinism()
    test_live_counters()
    test_titles_and_showcase()
    print("all unit tests passed")
    if "--e2e" in sys.argv:
        e2e()
        print("all e2e checks passed")


if __name__ == "__main__":
    main()
