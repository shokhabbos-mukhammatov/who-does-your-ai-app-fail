"""Shared Fireworks LLM client (OpenAI-compatible chat completions).

Only this module talks to the model API. The key is read from .env via
load_dotenv and is never logged or returned.
"""
import os
import time
import threading
from concurrent.futures import ThreadPoolExecutor

from dotenv import load_dotenv
from openai import OpenAI

load_dotenv(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".env"))

DEFAULT_MODEL = "deepseek-v4p1-flash-1214-ultrafast"

# One shared client; OpenAI SDK is thread-safe.
_client = None
_lock = threading.Lock()


def _get_client():
    global _client
    with _lock:
        if _client is None:
            key = os.getenv("FIREWORKS_API_KEY")
            if not key:
                raise RuntimeError("FIREWORKS_API_KEY missing from .env")
            _client = OpenAI(
                api_key=key,
                base_url=os.getenv("FIREWORKS_BASE_URL", "https://api.fireworks.ai/inference/v1"),
                # A normal ultra-fast call takes <1 s (p95 0.9 s); a hung call must not stall a live audit.
                timeout=float(os.getenv("LLM_TIMEOUT", "20")),
                max_retries=0,  # retries handled below so we can back off on 429
            )
        return _client


def _is_rate_limit(exc):
    status = getattr(exc, "status_code", None)
    return status == 429 or "rate" in str(exc).lower() and "limit" in str(exc).lower()


# --- Fallback provider -------------------------------------------------------------
# When the Fireworks Nexus key hits its usage/session limit, calls go to Anthropic
# (ANTHROPIC_API_KEY) for a cool-down window, then Fireworks is tried again.
# Approved by the buildathon mods for runtime calls; noted in README.
ANTHROPIC_MODEL = os.getenv("ANTHROPIC_MODEL", "claude-haiku-5-5")
_fw_down_until = 0.0
_COOLDOWN_S = 600


def _is_quota_error(exc):
    s = str(exc).lower()
    return getattr(exc, "status_code", None) in (402, 403, 429) and any(
        w in s for w in ("limit", "quota", "credit", "exceeded", "usage"))


def active_model():
    """The model currently answering (for result metadata)."""
    return ANTHROPIC_MODEL if (time.time() < _fw_down_until or os.getenv("LLM_PROVIDER") == "anthropic") else DEFAULT_MODEL


def _chat_anthropic(messages, temperature=0.7, max_tokens=512, retries=3):
    import httpx
    key = os.getenv("ANTHROPIC_API_KEY")
    if not key:
        raise RuntimeError("Fireworks limit reached and ANTHROPIC_API_KEY is not set")
    system = "\n".join(m["content"] for m in messages if m["role"] == "system")
    msgs = [{"role": m["role"], "content": m["content"]} for m in messages if m["role"] != "system"]
    # Claude 5.x models reject `temperature` ("deprecated for this model"), so it is not sent.
    body = {"model": ANTHROPIC_MODEL, "max_tokens": max(max_tokens, 600), "messages": msgs}
    if system:
        body["system"] = system
    last = None
    for attempt in range(retries):
        try:
            r = httpx.post("https://api.anthropic.com/v1/messages", json=body, timeout=float(os.getenv("LLM_TIMEOUT", "20")),
                           headers={"x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json"})
            if r.status_code == 200:
                return "".join(b.get("text", "") for b in r.json().get("content", []) if b.get("type") == "text").strip()
            last = RuntimeError(f"Anthropic HTTP {r.status_code}")
            if r.status_code not in (429, 500, 502, 503, 504, 529):
                raise last
        except httpx.HTTPError as e:
            last = e
        time.sleep(min(2 ** attempt, 8))
    raise RuntimeError(f"anthropic chat failed after {retries} attempts: {last}")


def chat(messages, model=None, temperature=0.7, max_tokens=512, retries=3, **kw):
    """Fireworks first; on a usage-limit error fall back to Anthropic for a cool-down window."""
    global _fw_down_until
    if os.getenv("LLM_PROVIDER") == "anthropic" or time.time() < _fw_down_until:
        return _chat_anthropic(messages, temperature, max_tokens)
    try:
        return _chat_fireworks(messages, model, temperature, max_tokens, retries, **kw)
    except Exception as e:  # noqa: BLE001
        cause = e.__cause__ or e
        s = str(e).lower()
        quota = _is_quota_error(e) or _is_quota_error(cause) or any(
            w in s for w in ("usage cap", "limit", "quota", "credit", "error code: 429"))
        if quota and os.getenv("ANTHROPIC_API_KEY"):
            _fw_down_until = time.time() + _COOLDOWN_S
            return _chat_anthropic(messages, temperature, max_tokens)
        raise


def _chat_fireworks(messages, model=None, temperature=0.7, max_tokens=512, retries=3, **kw):
    """Return only the assistant `content` string (reasoning_content is dropped)."""
    client = _get_client()
    model = model or DEFAULT_MODEL
    # Reasoning models spend tokens on reasoning_content first; give them room.
    max_tokens = max(max_tokens, 600)
    last = None
    for attempt in range(retries):
        try:
            resp = client.chat.completions.create(
                model=model,
                messages=messages,
                temperature=temperature,
                max_tokens=max_tokens,
                **kw,
            )
            msg = resp.choices[0].message
            content = (msg.content or "").strip()
            if content:
                return content
            # Reasoning consumed the whole budget: retry with a bigger budget.
            last = RuntimeError("empty content (reasoning used all max_tokens)")
            max_tokens = int(max_tokens * 1.6)
        except Exception as e:  # noqa: BLE001
            last = e
            if not _is_rate_limit(e) and getattr(e, "status_code", None) not in (500, 502, 503, 504, None):
                raise
        time.sleep(min(2 ** attempt, 20) + (0.25 * attempt if _is_rate_limit(last) else 0))
    raise RuntimeError(f"chat failed after {retries} attempts: {last}")


def chat_many(message_lists, model=None, concurrency=16, **kw):
    """Run chat() over many message lists in a thread pool, preserving order."""
    if not message_lists:
        return []
    with ThreadPoolExecutor(max_workers=concurrency) as ex:
        futures = [ex.submit(chat, m, model=model, **kw) for m in message_lists]
        return [f.result() for f in futures]
