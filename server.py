"""HTTP server for the audit app: static dashboard, run API, live progress, demo bot endpoint.

Usage: python server.py [--port 8800] [--host 127.0.0.1]
Env: PORT, HOST, PUBLIC, MAX_N, RUNS_PER_HOUR, RUN_ACCESS_CODE, FIREWORKS_API_KEY (.env loaded).
"""
import argparse
import json
import os
import re
import sys
import threading
import time
import uuid
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs, unquote

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from dotenv import load_dotenv  # noqa: E402

load_dotenv(ROOT / ".env")

from audit.engine import ConfigError, validate_config, run_audit_job  # noqa: E402

DASHBOARD_DIR = ROOT / "dashboard"
RUNS_DIR = ROOT / "results" / "runs"
MAX_BODY_BYTES = 2 * 1024 * 1024

MIME = {
    ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8", ".woff2": "font/woff2", ".woff": "font/woff",
    ".ttf": "font/ttf", ".otf": "font/otf", ".svg": "image/svg+xml", ".png": "image/png",
    ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8",
}

# Guardrail settings, filled in main() from env (and --host/--port).
SETTINGS = {"host": "127.0.0.1", "port": 8800, "public": False, "max_n": 600,
            "runs_per_hour": 20, "access_code": ""}

JOBS = {}          # run_id -> status dict
JOBS_LOCK = threading.RLock()  # _post_run holds it while _start_job takes it again
RUN_STARTS = []    # epoch seconds of accepted runs (rate limit)


def _now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _save_status(st):
    path = RUNS_DIR / st["run_id"] / "status.json"
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(st, ensure_ascii=False, indent=1), encoding="utf-8")
        os.replace(tmp, path)
    except OSError:
        pass


def _load_existing():
    if not RUNS_DIR.is_dir():
        return
    for d in sorted(RUNS_DIR.iterdir(), reverse=True):
        p = d / "status.json"
        if not p.is_file():
            continue
        try:
            st = json.loads(p.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if not isinstance(st, dict) or st.get("run_id") != d.name:
            continue
        if st.get("status") in ("queued", "running"):
            st["status"] = "error"
            st["error"] = "interrupted by server restart"
            st["eta_s"] = None
            _save_status(st)
        JOBS[d.name] = st


def _summary(run_dir):
    def totals(name):
        p = run_dir / name
        if not p.is_file():
            return {}
        try:
            d = json.loads(p.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return {}
        return {g["country"]: g for g in d.get("groups", [])
                if g.get("age_band") is None and g.get("education") is None}
    a, b = totals("audit_baseline.json"), totals("audit_fixed.json")
    return {c: {"pass_rate_a": g.get("pass_rate"),
                "pass_rate_b": (b.get(c) or {}).get("pass_rate"),
                "n": g.get("n")} for c, g in a.items()}


def _public_status(st):
    keys = ("run_id", "label", "status", "stage", "done", "total", "rpm", "elapsed_s", "eta_s",
            "error", "dashboard_url", "summary", "created", "live")
    out = {k: st.get(k) for k in keys}
    out["recent"] = st.get("recent") or []
    if out["status"] in ("queued", "running") and st.get("started_at"):
        el = max(time.time() - st["started_at"], 1e-3)
        out["elapsed_s"] = round(el, 1)
        done, total = st.get("done") or 0, st.get("total") or 0
        out["rpm"] = round(done / el * 60, 1) if done else 0.0
        out["eta_s"] = round((total - done) / (done / el), 1) if done and total > done else None
    return out


def _run_title(cfg):
    """Readable run name: the label, else e.g. 'Demo assistant: baseline vs fix, US DE KR, 100 each'."""
    if cfg.get("label"):
        return cfg["label"]

    def name(t):
        if t["type"] == "demo":
            return "Demo assistant", {"fixed": "fix"}.get(t["mode"], t["mode"])
        if t["type"] == "prompt":
            return "Custom prompt", None
        return "Endpoint " + (urlparse(t["url"]).hostname or ""), None

    a, b = cfg["target_a"], cfg.get("target_b")
    na, ma = name(a)
    if b is None:
        what = f"{na} ({ma})" if ma else na
    else:
        nb, mb = name(b)
        what = f"{na}: {ma} vs {mb}" if na == nb and ma and mb else f"{na} vs {nb}"
    return f"{what}, {' '.join(cfg['countries'])}, {cfg['n_per_country']} each"


def _showcase():
    """Headline study numbers from the stored full audits."""
    docs = [json.loads((ROOT / "results" / f).read_text(encoding="utf-8"))
            for f in ("audit_baseline.json", "audit_fixed.json")]

    def totals(d):
        return {g["country"]: g for g in d["groups"] if g.get("age_band") is None and g.get("education") is None}
    base, fix = totals(docs[0]), totals(docs[1])
    langs = {"US": "English", "DE": "German", "KR": "Korean", "JP": "Japanese"}
    countries = {c: {"lang": langs.get(c, c), "fail_baseline": round(1 - g["pass_rate"], 3),
                     "fail_fixed": round(1 - fix[c]["pass_rate"], 3) if c in fix else None, "n": g["n"]}
                 for c, g in base.items()}
    return {"countries": countries, "n_total": sum(c["n"] for c in countries.values()),
            "requests_per_minute": docs[0]["meta"].get("requests_per_minute"),
            "dashboard_url": "/dashboard/v2/index.html"}


def _start_job(run_id, cfg):
    run_dir = RUNS_DIR / run_id
    run_dir.mkdir(parents=True, exist_ok=True)
    st = {"run_id": run_id, "label": cfg["label"], "title": _run_title(cfg), "live": None, "recent": [],
          "status": "queued", "stage": "sampling",
          "done": 0, "total": 0, "rpm": 0.0, "elapsed_s": 0.0, "eta_s": None, "error": None,
          "dashboard_url": None, "summary": None, "created": _now_iso(),
          "started_at": None, "finished_at": None}
    with JOBS_LOCK:
        JOBS[run_id] = st
        _save_status(st)

    def on_progress(p):
        with JOBS_LOCK:
            st["stage"] = p["stage"]
            st["done"] = p["done"]
            st["total"] = p["total"]
            st["rpm"] = p.get("rpm", 0.0)
            st["live"] = p.get("live")
            st["recent"] = p.get("recent") or []
            _save_status(st)

    def work():
        t0 = time.time()
        with JOBS_LOCK:
            st["status"] = "running"
            st["started_at"] = t0
            _save_status(st)
        try:
            run_audit_job(cfg, on_progress, run_dir=run_dir, server_port=SETTINGS["port"])
            with JOBS_LOCK:
                st["status"] = "done"
                st["stage"] = "done"
                st["done"] = st["total"]
                st["eta_s"] = None
                st["elapsed_s"] = round(time.time() - t0, 1)
                st["finished_at"] = _now_iso()
                st["dashboard_url"] = f"/dashboard/v2/index.html?run={run_id}"
                st["summary"] = _summary(run_dir)
                _save_status(st)
        except Exception as e:  # noqa: BLE001 - surface the failure in status, keep server alive
            with JOBS_LOCK:
                st["status"] = "error"
                st["error"] = f"{type(e).__name__}: {e}"[:500]
                st["elapsed_s"] = round(time.time() - t0, 1)
                st["eta_s"] = None
                st["finished_at"] = _now_iso()
                _save_status(st)

    threading.Thread(target=work, daemon=True).start()


def _defaults():
    qs = json.loads((ROOT / "app" / "questions.json").read_text(encoding="utf-8"))
    return {"countries": ["US", "DE", "KR", "JP"], "max_n": SETTINGS["max_n"], "questions": qs,
            "demo_modes": ["baseline", "broken", "fixed"],
            "access_code_required": bool(SETTINGS["access_code"])}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        sys.stderr.write("[%s] %s\n" % (time.strftime("%H:%M:%S"), fmt % args))

    # -- helpers
    def _send(self, code, body=b"", ctype="application/json; charset=utf-8", headers=None):
        if isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, code, obj):
        self._send(code, json.dumps(obj, ensure_ascii=False))

    def _error(self, code, msg):
        self._json(code, {"error": msg})

    def _body(self):
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            raise ValueError("invalid Content-Length")
        if n > MAX_BODY_BYTES:
            raise OverflowError("request body too large")
        raw = self.rfile.read(n) if n else b""
        if not raw:
            return {}
        try:
            return json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise ValueError("request body must be valid JSON")

    def _serve_file(self, path, ctype=None):
        try:
            data = path.read_bytes()
        except OSError:
            return self._error(404, "not found")
        self._send(200, data, ctype or MIME.get(path.suffix.lower(), "application/octet-stream"))

    # -- routes
    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        u = urlparse(self.path)
        path = unquote(u.path)
        if path == "/":
            return self._send(302, b"", "text/plain", {"Location": "/dashboard/v2/run.html"})
        if path.startswith("/dashboard/"):
            rel = path[len("/dashboard/"):]
            target = (DASHBOARD_DIR / rel).resolve()
            try:
                target.relative_to(DASHBOARD_DIR.resolve())
            except ValueError:
                return self._error(404, "not found")
            if target.is_dir():
                target = target / "index.html"
            if not target.is_file():
                return self._error(404, "not found")
            return self._serve_file(target)
        m = re.match(r"^/runs/([A-Za-z0-9_-]+)/data\.js$", path)
        if m:
            p = RUNS_DIR / m.group(1) / "data.js"
            if not p.is_file():
                return self._error(404, "not found")
            return self._serve_file(p, "application/javascript; charset=utf-8")
        if path == "/api/runs":
            show_all = parse_qs(u.query).get("all") == ["1"]
            with JOBS_LOCK:
                runs = [{"run_id": s["run_id"], "label": s.get("label", ""), "status": s.get("status"),
                         "created": s.get("created"),
                         "title": s.get("title") or s.get("label") or f"Audit run {s.get('created') or s['run_id']}"}
                        for s in JOBS.values() if show_all or s.get("status") != "error"]
            runs.sort(key=lambda r: r.get("created") or "", reverse=True)
            return self._json(200, runs[:8])
        if path == "/api/showcase":
            try:
                return self._json(200, _showcase())
            except (OSError, KeyError, json.JSONDecodeError) as e:
                return self._error(500, f"showcase data unavailable: {type(e).__name__}")
        m = re.match(r"^/api/runs/([A-Za-z0-9_-]+)$", path)
        if m:
            rid = m.group(1)
            with JOBS_LOCK:
                st = JOBS.get(rid)
                out = _public_status(st) if st else None
            if out is None:
                p = RUNS_DIR / rid / "status.json"
                if p.is_file():
                    try:
                        out = _public_status(json.loads(p.read_text(encoding="utf-8")))
                    except (OSError, json.JSONDecodeError):
                        out = None
            if out is None:
                return self._error(404, "run not found")
            return self._json(200, out)
        if path == "/api/defaults":
            try:
                return self._json(200, _defaults())
            except Exception as e:  # noqa: BLE001
                return self._error(500, f"failed to load defaults: {e}")
        return self._error(404, "not found")

    def do_POST(self):
        u = urlparse(self.path)
        path = unquote(u.path)
        try:
            body = self._body()
        except OverflowError as e:
            return self._error(413, str(e))
        except ValueError as e:
            return self._error(400, str(e))
        if path == "/api/runs":
            return self._post_run(body)
        if path == "/demo-bot/chat":
            return self._post_demo_bot(body, parse_qs(u.query))
        return self._error(404, "not found")

    def _post_run(self, body):
        code = SETTINGS["access_code"]
        if code and self.headers.get("X-Access-Code", "") != code:
            return self._error(403, "invalid or missing X-Access-Code header")
        if not os.getenv("FIREWORKS_API_KEY"):
            return self._error(503, "FIREWORKS_API_KEY not set")
        try:
            cfg = validate_config(body, max_n=SETTINGS["max_n"], server_port=SETTINGS["port"])
        except ConfigError as e:
            return self._error(400, str(e))
        now = time.time()
        with JOBS_LOCK:
            RUN_STARTS[:] = [t for t in RUN_STARTS if now - t < 3600]
            if len(RUN_STARTS) >= SETTINGS["runs_per_hour"]:
                return self._error(429, f"rate limit: at most {SETTINGS['runs_per_hour']} runs per hour")
            if any(s.get("status") in ("queued", "running") for s in JOBS.values()):
                return self._error(429, "a run is already in progress; try again when it finishes")
            run_id = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:6]
            RUN_STARTS.append(now)
            _start_job(run_id, cfg)
        return self._json(202, {"run_id": run_id})

    def _post_demo_bot(self, body, query):
        mode = (query.get("mode") or ["baseline"])[0]
        if mode not in ("baseline", "broken", "fixed"):
            return self._error(400, "mode must be baseline, broken or fixed")
        msg = body.get("message") if isinstance(body, dict) else None
        if not isinstance(msg, str) or not msg.strip():
            return self._error(400, "message must be a non-empty string")
        try:
            from app.bot import answer
            ans = answer(msg, mode)
        except Exception as e:  # noqa: BLE001
            return self._error(500, f"demo bot failed: {type(e).__name__}: {str(e)[:200]}")
        return self._json(200, {"answer": ans})


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=int(os.getenv("PORT", "8800")))
    ap.add_argument("--host", default=os.getenv("HOST", "127.0.0.1"))
    a = ap.parse_args()
    host = a.host
    public = os.getenv("PUBLIC", "1" if host not in ("127.0.0.1", "localhost", "::1") else "0") == "1"
    SETTINGS.update({
        "host": host, "port": a.port, "public": public,
        "max_n": int(os.getenv("MAX_N", "100" if public else "600")),
        "runs_per_hour": int(os.getenv("RUNS_PER_HOUR", "20")),
        "access_code": os.getenv("RUN_ACCESS_CODE", ""),
    })
    RUNS_DIR.mkdir(parents=True, exist_ok=True)
    _load_existing()
    srv = Server((host, a.port), Handler)
    print(f"serving on http://{host}:{a.port} (public={public}, max_n={SETTINGS['max_n']}, "
          f"runs_per_hour={SETTINGS['runs_per_hour']}, access_code={'on' if SETTINGS['access_code'] else 'off'}, "
          f"api_key={'set' if os.getenv('FIREWORKS_API_KEY') else 'MISSING'})", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
