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


def chat(messages, model=None, temperature=0.7, max_tokens=512, retries=3, **kw):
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
