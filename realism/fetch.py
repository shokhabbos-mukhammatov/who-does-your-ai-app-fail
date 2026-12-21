"""Pull first user turns from allenai/WildChat-1M (ODC-BY) via the HF datasets-server /filter API.
Writes realism/data/raw_{country}.parquet with columns text, hashed_ip, conversation_hash, timestamp."""
import random, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import httpx, pandas as pd

DATA = Path(__file__).parent / "data"
URL = "https://datasets-server.huggingface.co/filter"
QUERIES = {  # country code -> (country, language, cap)
    "US": ("United States", "English", 4000),
    "DE": ("Germany", "German", None),
    "KR": ("South Korea", "Korean", None),
}
PAGE = 100


def get(where, offset, tries=6):
    p = {"dataset": "allenai/WildChat-1M", "config": "default", "split": "train",
         "where": where, "offset": offset, "length": PAGE}
    for i in range(tries):
        try:
            r = httpx.get(URL, params=p, timeout=120)
            if r.status_code == 200:
                return r.json()
        except httpx.HTTPError:
            pass
        time.sleep(2 * (i + 1))
    raise RuntimeError(f"filter failed at offset {offset}")


def fetch(code):
    country, lang, cap = QUERIES[code]
    where = f"\"country\"='{country}' AND \"language\"='{lang}'"
    total = get(where, 0)["num_rows_total"]
    offsets = list(range(0, total, PAGE))
    if cap:  # random pages across the whole US range, not just the earliest rows
        offsets = sorted(random.Random(0).sample(offsets, cap // PAGE))
    with ThreadPoolExecutor(8) as ex:
        pages = list(ex.map(lambda o: get(where, o), offsets))
    rows = []
    for pg in pages:
        for r in pg["rows"]:
            r = r["row"]
            first = next((t for t in r["conversation"] if t["role"] == "user"), None)
            if first:
                rows.append({"text": first["content"], "hashed_ip": r["hashed_ip"],
                             "conversation_hash": r["conversation_hash"], "timestamp": str(r["timestamp"])})
    df = pd.DataFrame(rows)
    df.to_parquet(DATA / f"raw_{code}.parquet")
    print(code, "total_matching", total, "fetched", len(df), flush=True)


if __name__ == "__main__":
    DATA.mkdir(exist_ok=True)
    t = time.time()
    for c in QUERIES:
        fetch(c)
    print(f"fetch runtime {time.time() - t:.0f}s")
