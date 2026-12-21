# common/ — shared LLM client (WS3)

`common/llm.py` is the only module that calls the model API. It uses the OpenAI SDK against Fireworks' OpenAI-compatible endpoint (`FIREWORKS_BASE_URL` from `.env`); the key is loaded with `load_dotenv` and never logged.

```python
from common.llm import chat, chat_many
chat(messages, model=None, temperature=0.7, max_tokens=512) -> str
chat_many(list_of_message_lists, model=None, concurrency=16, **kw) -> list[str]   # order-preserving thread pool
```

- Default model: **`deepseek-v4p1-flash-1214-ultrafast`** (Fireworks Nexus).
- It is a reasoning model: responses carry `reasoning_content` plus `content`. `chat()` returns **only `content`**, floors `max_tokens` at 600, and retries with a 1.6× larger budget if reasoning consumed the whole allowance (so callers can pass 512 safely).
- Retries: up to 3 attempts with exponential backoff, on 429/5xx/timeouts; other 4xx raise immediately. Per-call timeout 20 s (env `LLM_TIMEOUT`), so one hung call can't stall a live audit for minutes.
- `python common/bench.py` reproduces the numbers below (`BENCH_N`, `BENCH_CONC` env vars).

## Measured throughput (`python common/bench.py`, N=32 short prompts, max_tokens=600)

| concurrency | ok | wall | req/s | output tok/s | total tok/s | p50 latency | p95 latency | errors |
|---|---|---|---|---|---|---|---|---|
| 1 | 32/32 | 13.55 s | 2.36 | 209 | 313 | 0.40 s | 0.61 s | 0 |
| 8 | 32/32 | 1.78 s | 17.9 | 1,700 | 2,489 | 0.40 s | 0.51 s | 0 |
| 16 | 32/32 | 0.94 s | 33.9 | 3,149 | 4,640 | 0.38 s | 0.52 s | 0 |
| 32 | 32/32 | 0.93 s | 34.6 | 3,042 | 4,562 | 0.66 s | 0.85 s | 0 |

- **Zero rate-limit (429) or other errors** in all runs (128 calls total, plus ~1,800 generation calls with 0 failures).
- Throughput saturates around concurrency 16 (~34 req/s, ~3.1k output tok/s); concurrency 32 gives no extra throughput and doubles latency. **Safe default: 16** (the `chat_many` default).
- Prompt+output token counts come from the API `usage` field in the benchmark; `chat()` itself returns only text.
- Real workload (`personas/generate.py`, 1,800 persona requests, concurrency 16): 104.8 s wall = **1,031 requests/min**, ~1,103 estimated output tok/s (chars/3.5), mean 225 chars, 0 API errors, 0 language-check failures (no retries needed).
