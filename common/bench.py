"""Throughput / concurrency benchmark for common/llm.py. Usage: python common/bench.py"""
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common.llm import _get_client, DEFAULT_MODEL  # noqa: E402

PROMPT = "Write one short casual sentence asking about ESTA travel to the US."
N = int(os.environ.get("BENCH_N", "32"))


def run(concurrency):
    from concurrent.futures import ThreadPoolExecutor
    c = _get_client()

    def one(_):
        t = time.time()
        try:
            r = c.chat.completions.create(model=DEFAULT_MODEL, messages=[{"role": "user", "content": PROMPT}],
                                          temperature=0.7, max_tokens=600)
            return time.time() - t, r.usage.completion_tokens if r.usage else 0, r.usage.prompt_tokens if r.usage else 0, None
        except Exception as e:  # noqa: BLE001
            return time.time() - t, 0, 0, getattr(e, "status_code", None) or type(e).__name__

    t0 = time.time()
    with ThreadPoolExecutor(max_workers=concurrency) as ex:
        res = list(ex.map(one, range(N)))
    wall = time.time() - t0
    ok = [r for r in res if r[3] is None]
    errs = {}
    for r in res:
        if r[3] is not None:
            errs[str(r[3])] = errs.get(str(r[3]), 0) + 1
    ct = sum(r[1] for r in ok)
    pt = sum(r[2] for r in ok)
    lat = sorted(r[0] for r in ok)
    print(f"concurrency={concurrency:3d} n={N} ok={len(ok)} wall={wall:.2f}s "
          f"req/s={len(ok)/wall:.2f} out_tok/s={ct/wall:.1f} total_tok/s={(ct+pt)/wall:.1f} "
          f"mean_out_tok={ct/max(len(ok),1):.0f} p50_lat={lat[len(lat)//2]:.2f}s p95_lat={lat[int(len(lat)*.95)-1]:.2f}s "
          f"errors={errs or 0}")


if __name__ == "__main__":
    print("model:", DEFAULT_MODEL)
    for conc in [int(x) for x in os.environ.get("BENCH_CONC", "1,8,16,32").split(",")]:
        run(conc)
