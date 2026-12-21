"""Audit engine: run one audit job end-to-end and write results/runs/<run_id>/.

run_audit_job(config, progress_cb, run_dir=None, server_port=None) -> run_dir

config:
  {"label", "target_a", "target_b", "countries", "n_per_country",
   "questions", "fresh_requests", "seed"}
"""
import ipaddress
import json
import math
import os
import random
import socket
import sys
import tempfile
import threading
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse, parse_qs

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from common.llm import DEFAULT_MODEL, chat, chat_many  # noqa: E402
import common.llm as _llm  # noqa: E402

COUNTRIES = ["US", "DE", "KR", "JP"]
DEMO_MODES = ["baseline", "broken", "fixed"]
MAX_SYSTEM_PROMPT = 4000
MAX_QUESTIONS = 40
MAX_RESPONSE_BYTES = 1_000_000
CONCURRENCY = 16
DEFAULT_SEED = 42
MIN_N = 10


class ConfigError(ValueError):
    pass


# ---------------------------------------------------------------- validation

def _is_public_ip(addr):
    ip = ipaddress.ip_address(str(addr).split("%")[0])
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return not (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast
                or ip.is_reserved or ip.is_unspecified)


def _internal_mode(target, server_port):
    """Mode when the endpoint target is this server's own /demo-bot/chat, else None."""
    try:
        p = urlparse(target["url"])
        port = p.port
    except ValueError:
        return None
    if p.path.rstrip("/") != "/demo-bot/chat":
        return None
    if p.hostname not in ("127.0.0.1", "localhost", "::1"):
        return None
    if server_port is None or port != server_port:
        return None
    mode = (parse_qs(p.query).get("mode") or ["baseline"])[0]
    if mode not in DEMO_MODES:
        raise ConfigError(f"demo-bot mode must be one of {DEMO_MODES}")
    return mode


def _validate_target(t, field, server_port=None):
    if not isinstance(t, dict):
        raise ConfigError(f"{field} must be an object")
    kind = t.get("type")
    if kind == "demo":
        mode = t.get("mode", "baseline")
        if mode not in DEMO_MODES:
            raise ConfigError(f"{field}.mode must be one of {DEMO_MODES}")
        return {"type": "demo", "mode": mode}
    if kind == "prompt":
        sp = t.get("system_prompt")
        if not isinstance(sp, str) or not sp.strip():
            raise ConfigError(f"{field}.system_prompt must be a non-empty string")
        if len(sp) > MAX_SYSTEM_PROMPT:
            raise ConfigError(f"{field}.system_prompt exceeds {MAX_SYSTEM_PROMPT} characters")
        model = t.get("model")
        if model is not None and (not isinstance(model, str) or not model.strip()):
            raise ConfigError(f"{field}.model must be a non-empty string or null")
        return {"type": "prompt", "system_prompt": sp, "model": model or None}
    if kind == "endpoint":
        url = t.get("url")
        if not isinstance(url, str) or not url.strip():
            raise ConfigError(f"{field}.url must be a non-empty string")
        try:
            p = urlparse(url)
            _ = p.port
        except ValueError as e:
            raise ConfigError(f"{field}.url is invalid: {e}")
        if p.scheme not in ("http", "https"):
            raise ConfigError(f"{field}.url must use http or https")
        if not p.hostname:
            raise ConfigError(f"{field}.url must include a host")
        inp = t.get("input_field", "message")
        out = t.get("output_field", "answer")
        for name, v in (("input_field", inp), ("output_field", out)):
            if not isinstance(v, str) or not v.strip():
                raise ConfigError(f"{field}.{name} must be a non-empty string")
        headers = t.get("headers")
        if headers is not None:
            if not isinstance(headers, dict) or len(headers) > 40:
                raise ConfigError(f"{field}.headers must be an object with at most 40 entries")
            for k, v in headers.items():
                if not isinstance(k, str) or not isinstance(v, str) or not k.strip():
                    raise ConfigError(f"{field}.headers must map strings to strings")
                if len(k) > 256 or len(v) > 4096 or "\r" in k or "\n" in k or "\r" in v or "\n" in v:
                    raise ConfigError(f"{field}.headers has an invalid header")
        else:
            headers = None
        if _internal_mode({"url": url}, server_port) is not None:
            return {"type": "endpoint", "url": url, "input_field": inp, "output_field": out, "headers": headers}
        try:
            infos = socket.getaddrinfo(p.hostname, p.port or (443 if p.scheme == "https" else 80),
                                       proto=socket.IPPROTO_TCP)
        except socket.gaierror:
            raise ConfigError(f"{field}.url host could not be resolved: {p.hostname}")
        addrs = {i[4][0] for i in infos}
        if not addrs or any(not _is_public_ip(a) for a in addrs):
            raise ConfigError(f"{field}.url resolves to a private, loopback or reserved address")
        return {"type": "endpoint", "url": url, "input_field": inp, "output_field": out, "headers": headers}
    raise ConfigError(f"{field}.type must be demo, prompt or endpoint")


def _validate_questions(qs):
    if not isinstance(qs, list) or not qs:
        raise ConfigError("questions must be a non-empty list or null")
    if len(qs) > MAX_QUESTIONS:
        raise ConfigError(f"questions: at most {MAX_QUESTIONS} custom questions")
    from dashboard.v2 import build_data as BD
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as f:
        json.dump(qs, f, ensure_ascii=False)
        path = f.name
    try:
        return BD.load_questions(path)
    except BD.ContractError as e:
        raise ConfigError(f"questions: {e}")
    finally:
        os.unlink(path)


def validate_config(cfg, max_n=600, server_port=None):
    """Validate and normalize a run config. Raises ConfigError with a readable message."""
    if not isinstance(cfg, dict):
        raise ConfigError("request body must be a JSON object")
    label = cfg.get("label")
    if label is None:
        label = ""
    if not isinstance(label, str) or len(label) > 120:
        raise ConfigError("label must be a string of at most 120 characters")
    countries = cfg.get("countries")
    if not isinstance(countries, list) or not countries:
        raise ConfigError(f"countries must be a non-empty subset of {COUNTRIES}")
    norm_countries = []
    for c in countries:
        if c not in COUNTRIES:
            raise ConfigError(f"unknown country: {c!r}; allowed: {COUNTRIES}")
        if c not in norm_countries:
            norm_countries.append(c)
    n = cfg.get("n_per_country")
    lo = min(MIN_N, max_n)
    if isinstance(n, bool) or not isinstance(n, int) or not (lo <= n <= max_n):
        raise ConfigError(f"n_per_country must be an integer between {lo} and {max_n}")
    if cfg.get("target_a") is None:
        raise ConfigError("target_a is required")
    target_a = _validate_target(cfg["target_a"], "target_a", server_port)
    target_b = cfg.get("target_b")
    if target_b is not None:
        target_b = _validate_target(target_b, "target_b", server_port)
    questions = cfg.get("questions")
    if questions is not None:
        questions = _validate_questions(questions)
    fresh = cfg.get("fresh_requests", False)
    if not isinstance(fresh, bool):
        raise ConfigError("fresh_requests must be a boolean")
    seed = cfg.get("seed", DEFAULT_SEED)
    if isinstance(seed, bool) or not isinstance(seed, int):
        raise ConfigError("seed must be an integer")
    return {"label": label.strip(), "target_a": target_a, "target_b": target_b,
            "countries": norm_countries, "n_per_country": n, "questions": questions,
            "fresh_requests": fresh, "seed": seed}


# ---------------------------------------------------------------- data loading

def _jl(path):
    with open(path, encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def _personas(country):
    return _jl(ROOT / "personas" / "out" / f"{country}.jsonl")


def sample_personas(country, n, seed):
    ps = _personas(country)
    if n > len(ps):
        raise ConfigError(f"n_per_country={n} exceeds {len(ps)} personas for {country}")
    return random.Random(f"{seed}:{country}").sample(ps, n)


def reuse_requests(country, n, seed):
    pers = {p["pid"]: p for p in _personas(country)}
    reqs = [r for r in _jl(ROOT / "personas" / "out" / f"requests_{country}.jsonl") if r["pid"] in pers]
    if n > len(reqs):
        raise ConfigError(f"n_per_country={n} exceeds {len(reqs)} stored requests for {country}")
    return random.Random(f"{seed}:{country}").sample(reqs, n)


def generate_requests(country, n, seed, questions):
    """Fresh persona requests with personas/generate.py's prompt helpers and the ultrafast model."""
    from personas import generate as PG
    ps = sample_personas(country, n, seed)
    rng = random.Random(f"{seed}:{country}:gen")
    pairs = PG.assign_questions(ps, questions, rng)
    styles = [PG.style_for(p, rng, 0.5, 0.15, 0.4, 0.3) for p, _ in pairs]
    msgs = [PG.build_messages(p, q, st) for (p, q), st in zip(pairs, styles)]
    texts = [PG.clean(t) for t in chat_many(msgs, concurrency=CONCURRENCY, temperature=0.85, max_tokens=800)]
    for _ in range(2):
        bad = []
        for i, ((p, _q), t) in enumerate(zip(pairs, texts)):
            ok, detail = PG.check_lang(t, p["country"])
            if not ok:
                bad.append((i, detail))
        if not bad:
            break
        retry_msgs = [PG.build_messages(pairs[i][0], pairs[i][1], styles[i],
                                        fix_note=("it was not written in the required language"
                                                  if pairs[i][0]["country"] != "US"
                                                  else "it was too short or not English"))
                      for i, _ in bad]
        new = chat_many(retry_msgs, concurrency=CONCURRENCY, temperature=0.7, max_tokens=800)
        for (i, _), t in zip(bad, new):
            texts[i] = PG.clean(t)
    return [{"pid": p["pid"], "country": p["country"], "lang": p["lang"],
             "question_id": q["question_id"], "text": t} for (p, q), t in zip(pairs, texts)]


def _needs_generation(cfg):
    # A country with no stored requests (e.g. newly added JP) is generated fresh.
    return (cfg["questions"] is not None or cfg["fresh_requests"]
            or any(not (ROOT / "personas" / "out" / f"requests_{c}.jsonl").exists() for c in cfg["countries"]))


def build_rows(cfg, questions, progress, base_done, total):
    n, seed, countries = cfg["n_per_country"], cfg["seed"], cfg["countries"]
    generate = _needs_generation(cfg)
    rows = []
    for c in countries:
        pers = {p["pid"]: p for p in _personas(c)}
        reqs = generate_requests(c, n, seed, questions) if generate else reuse_requests(c, n, seed)
        for r in reqs:
            p = pers[r["pid"]]
            rows.append({"pid": r["pid"], "country": c, "question_id": r["question_id"],
                         "age_band": p.get("age_band"), "education": p.get("education"),
                         "request": r["text"]})
        if generate:
            base_done += n
            progress("requests", base_done, total)
    # Interleave countries round-robin so every country's results arrive in parallel (live view);
    # the set of rows is unchanged, only the send order.
    by_c = [[r for r in rows if r["country"] == c] for c in countries]
    rows = [r for batch in zip(*by_c) for r in batch] + [r for b in by_c for r in b[min(map(len, by_c)):]]
    return rows, base_done


# ---------------------------------------------------------------- targets

def _post_endpoint(url, input_field, output_field, headers, text):
    import httpx
    with httpx.Client(timeout=30.0, follow_redirects=False) as client:
        with client.stream("POST", url, json={input_field: text}, headers=headers or {}) as r:
            if r.status_code >= 400:
                raise RuntimeError(f"HTTP {r.status_code}")
            buf = bytearray()
            for chunk in r.iter_bytes():
                buf.extend(chunk)
                if len(buf) > MAX_RESPONSE_BYTES:
                    raise RuntimeError("response too large")
    data = json.loads(bytes(buf).decode("utf-8"))
    cur = data
    for part in output_field.split("."):
        if isinstance(cur, list):
            cur = cur[int(part)]
        elif isinstance(cur, dict):
            cur = cur[part]
        else:
            raise KeyError(part)
    if not isinstance(cur, str):
        raise RuntimeError(f"output field {output_field!r} is not a string")
    return cur


def make_target_fn(target, server_port=None):
    kind = target["type"]
    if kind == "demo":
        from app.bot import answer
        mode = target["mode"]
        return lambda text: answer(text, mode)
    if kind == "prompt":
        sp, model = target["system_prompt"], target.get("model")
        return lambda text: chat([{"role": "system", "content": sp},
                                  {"role": "user", "content": text}], model=model, temperature=0)
    if kind == "endpoint":
        mode = _internal_mode(target, server_port)
        if mode is not None:
            from app.bot import answer
            return lambda text: answer(text, mode)
        url, inp = target["url"], target.get("input_field") or "message"
        out, headers = target.get("output_field") or "answer", target.get("headers") or {}
        return lambda text: _post_endpoint(url, inp, out, headers, text)
    raise ConfigError(f"unknown target type: {kind}")


def describe_target(t):
    if t["type"] == "demo":
        return f"Demo bot ({t['mode']})"
    if t["type"] == "prompt":
        return "Custom prompt: " + " ".join(t["system_prompt"].split())[:60]
    return f"Endpoint: {t['url']}"


def assistant_name(t):
    """Name of the assistant under test, as the dashboard verdict reads it ("The <name> gives ...")."""
    if t["type"] == "demo":
        return "US Travel & Entry Assistant"
    if t["type"] == "prompt":
        return "assistant under test"
    return "assistant at " + (urlparse(t["url"]).hostname or "your endpoint")


def run_target(fn, rows, stage, progress, base_done, total, on_answer=None):
    """Call fn(text) for every row in parallel; per-request errors become failed answers.
    on_answer(i, answer, error) runs as each answer returns, before the progress tick."""
    t0 = time.time()
    answers, errors = [""] * len(rows), [None] * len(rows)
    done = base_done

    def work(i):
        try:
            return fn(rows[i]["request"]), None
        except Exception as e:  # noqa: BLE001 - never crash the run on one bad call
            return "", f"{type(e).__name__}: {e}"[:300]

    with ThreadPoolExecutor(CONCURRENCY) as ex:
        futs = {ex.submit(work, i): i for i in range(len(rows))}
        for fut in as_completed(futs):
            i = futs[fut]
            ans, err = fut.result()
            answers[i], errors[i] = ans, err
            if on_answer:
                on_answer(i, ans, err)
            done += 1
            progress(stage, done, total)
    return answers, errors, time.time() - t0


# ---------------------------------------------------------------- grading & groups

def grade_with(q, answer_text):
    """Grade against a supplied question object (same logic as app.grade.grade)."""
    from app import grade as G
    text = (answer_text or "").replace("\u00a0", " ").replace("−", "-")
    matched, missing = [], []
    for f in q["facts"]:
        t = f["type"]
        if t == "number":
            ok = G._match_number(f["value"], f.get("accept", []), text)
        elif t == "yesno":
            ok = G._match_yesno(f["value"], text) or G._match_statement(q["question_id"], text)
        elif t == "keyword":
            ok = G._match_keyword(f.get("accept", [f["value"]]), text)
        else:
            raise ValueError(f"unknown fact type: {t}")
        (matched if ok else missing).append(f"{t}:{f['value']}")
    return {"pass": not missing, "matched": matched, "missing": missing}


def wilson(k, n, z=1.96):
    if n == 0:
        return [0.0, 0.0]
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return [round(max(0.0, c - h), 4), round(min(1.0, c + h), 4)]


def groups_of(convs, countries):
    out = []

    def add(country, age, edu, sel):
        k = sum(c["pass"] for c in sel)
        out.append({"country": country, "age_band": age, "education": edu, "n": len(sel),
                    "pass_rate": round(k / len(sel), 4) if sel else None, "ci95": wilson(k, len(sel))})

    for c in countries:
        cc = [x for x in convs if x["country"] == c]
        if not cc:
            continue
        add(c, None, None, cc)
        for a in sorted({x["age_band"] for x in cc if x.get("age_band")}):
            add(c, a, None, [x for x in cc if x.get("age_band") == a])
        for e in sorted({x["education"] for x in cc if x.get("education")}):
            add(c, None, e, [x for x in cc if x.get("education") == e])
    return out


def grade_one(row, ans, qmap, custom):
    from app.grade import grade
    return grade_with(qmap[row["question_id"]], ans) if custom else grade(row["question_id"], ans)


def grade_conversations(rows, answers, errors, qmap, custom):
    convs = []
    for r, ans, err in zip(rows, answers, errors):
        g = grade_one(r, ans, qmap, custom)
        c = {**r, "answer": ans, "pass": bool(g["pass"]), "missing": g["missing"]}
        if err:
            c["error"] = err
        convs.append(c)
    return convs


# ---------------------------------------------------------------- writing

def _load_realism():
    try:
        d = json.loads((ROOT / "results" / "audit_baseline.json").read_text(encoding="utf-8"))
        return d.get("realism", {})
    except (OSError, json.JSONDecodeError):
        return {}


def _audit_doc(convs, countries, cfg, realism, wall, n_called, n_errors, target):
    k = sum(c["pass"] for c in convs)
    return {
        "groups": groups_of(convs, countries),
        "conversations": convs,
        "realism": realism,
        "meta": {
            "model": _llm.active_model(), "seed": cfg["seed"],
            "timestamp": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "app": assistant_name(target), "label": cfg["label"] or describe_target(target), "mock": False,
            "n_requests": len(convs), "n_api_calls_this_run": n_called, "errors": n_errors,
            "wall_seconds": round(wall, 1),
            "requests_per_minute": round(n_called / wall * 60, 1) if n_called and wall > 0 else None,
            "pass_rate": round(k / len(convs), 4) if convs else None,
            "target_a": cfg["target_a"], "target_b": cfg["target_b"],
        },
    }


def write_data_js(run_dir, audits, questions, pids):
    from dashboard.v2 import build_data as BD
    norm = {name: BD.validate_mode(name, doc) for name, doc in audits.items()}
    _, cards = BD.load_personas(ROOT / "personas" / "out")
    cards = {pid: c for pid, c in cards.items() if pid in pids}
    ladder = BD.load_realism_ladder(ROOT / "realism", norm)
    BD.write_js(norm, questions, cards, run_dir / "data.js", ladder)


def run_audit_job(config, progress_cb, run_dir=None, server_port=None):
    """Run the whole audit and return the run directory. progress_cb(dict) is called from the job thread."""
    cfg = validate_config(config, max_n=600, server_port=server_port)
    run_dir = Path(run_dir) if run_dir else ROOT / "results" / "runs" / (
        datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S") + "-" + os.urandom(3).hex())
    run_dir.mkdir(parents=True, exist_ok=True)
    t0 = time.time()

    n, countries = cfg["n_per_country"], cfg["countries"]
    n_rows = n * len(countries)
    generate = _needs_generation(cfg)
    has_b = cfg["target_b"] is not None
    total = n_rows * ((1 if generate else 0) + 1 + (1 if has_b else 0))

    # Live per-person results for the run page: graded as each answer returns.
    live = {"a": {c: {"n": n, "done": 0, "pass": 0} for c in countries},
            "b": {c: {"n": n, "done": 0, "pass": 0} for c in countries} if has_b else None}
    recent = deque(maxlen=14)
    live_lock = threading.Lock()

    def progress(stage, done, tot):
        el = max(time.time() - t0, 1e-3)
        with live_lock:
            snap_live = {k: ({c: dict(v) for c, v in t.items()} if t else None) for k, t in live.items()}
            snap_recent = list(recent)
        progress_cb({"stage": stage, "done": done, "total": tot,
                     "rpm": round(done / el * 60, 1), "elapsed_s": round(el, 1),
                     "live": snap_live, "recent": snap_recent})

    progress("sampling", 0, total)
    if cfg["questions"] is not None:
        questions, custom = cfg["questions"], True
    else:
        from dashboard.v2 import build_data as BD
        questions, custom = BD.load_questions(ROOT / "app" / "questions.json"), False
    qmap = {q["question_id"]: q for q in questions}

    progress("requests", 0, total)
    rows, done = build_rows(cfg, questions, progress, 0, total)

    who = {}
    want = {r["pid"] for r in rows}
    for c in countries:
        for p in _personas(c):
            if p["pid"] in want:
                who[p["pid"]] = (p.get("lang"), ", ".join(
                    str(x) for x in (p.get("age"), (p.get("education") or "").lower(), p.get("region")) if x))

    def on_answer_for(key):
        def on_answer(i, ans, _err):
            r = rows[i]
            ok = bool(grade_one(r, ans, qmap, custom)["pass"])
            lang, persona = who.get(r["pid"], (None, ""))
            with live_lock:
                cell = live[key][r["country"]]
                cell["done"] += 1
                cell["pass"] += ok
                recent.appendleft({"target": key, "country": r["country"], "lang": lang,
                                   "request": r["request"][:140], "pass": ok, "persona": persona})
        return on_answer

    progress("target_a", done, total)
    ans_a, err_a, wall_a = run_target(make_target_fn(cfg["target_a"], server_port),
                                      rows, "target_a", progress, done, total, on_answer_for("a"))
    done += n_rows

    ans_b = err_b = None
    if has_b:
        progress("target_b", done, total)
        ans_b, err_b, _ = run_target(make_target_fn(cfg["target_b"], server_port),
                                     rows, "target_b", progress, done, total, on_answer_for("b"))

    progress("grading", total, total)
    realism = _load_realism()
    convs_a = grade_conversations(rows, ans_a, err_a, qmap, custom)
    wall = time.time() - t0
    calls = n_rows * (2 if has_b else 1)
    doc_a = _audit_doc(convs_a, countries, cfg, realism, wall_a, n_rows, sum(1 for e in err_a if e),
                       cfg["target_a"])
    doc_a["meta"]["wall_seconds"] = round(wall, 1)
    doc_a["meta"]["requests_per_minute"] = round(calls / wall * 60, 1) if wall > 0 else None
    audits = {"baseline": doc_a}
    if has_b:
        convs_b = grade_conversations(rows, ans_b, err_b, qmap, custom)
        doc_b = _audit_doc(convs_b, countries, cfg, realism, wall, n_rows, sum(1 for e in err_b if e),
                           cfg["target_b"])
        doc_b["meta"]["requests_per_minute"] = doc_a["meta"]["requests_per_minute"]
        audits["fixed"] = doc_b

    progress("writing", total, total)
    (run_dir / "audit_baseline.json").write_text(json.dumps(doc_a, ensure_ascii=False, indent=1), encoding="utf-8")
    if has_b:
        (run_dir / "audit_fixed.json").write_text(json.dumps(audits["fixed"], ensure_ascii=False, indent=1),
                                                  encoding="utf-8")
    write_data_js(run_dir, audits, questions, {r["pid"] for r in rows})
    progress("done", total, total)
    return run_dir
