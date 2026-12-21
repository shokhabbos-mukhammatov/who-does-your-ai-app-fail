"""Sample census-grounded personas from NVIDIA Nemotron-Personas (US/DE/KR/JP).

Usage: python personas/sample.py [--n 600] [--seed 42]
Reads one cached parquet shard per country in personas/cache/ (download with
`python personas/sample.py --download`), writes personas/out/{US,DE,KR,JP}.jsonl.

The Nemotron datasets are census-calibrated, so a uniform random sample of
adults is self-weighting (no reweighting needed). US rows under 18 are dropped.
"""
import argparse
import glob
import json
import os

import pyarrow.parquet as pq

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, "personas", "cache")
OUT = os.path.join(ROOT, "personas", "out")

SOURCES = {
    "US": ("nvidia/Nemotron-Personas-USA", "data/train-00000-of-00011.parquet"),
    "DE": ("nvidia/Nemotron-Personas-Germany", "data/train-00000-of-00010.parquet"),
    "KR": ("nvidia/Nemotron-Personas-Korea", "data/train-00000-of-00009.parquet"),
    "JP": ("nvidia/Nemotron-Personas-Japan", "data/train-00000-of-00008.parquet"),
}
LANG = {"US": "en", "DE": "de", "KR": "ko", "JP": "ja"}

EDU_MAP = {
    # US
    "less_than_9th": "Less than 9th grade",
    "9th_12th_no_diploma": "Some high school, no diploma",
    "high_school": "High school",
    "some_college": "Some college",
    "associates": "Associate degree",
    "bachelors": "Bachelor's degree",
    "graduate": "Graduate degree",
    # DE
    "Lehre, Berufsausbildung im dualen System": "Vocational apprenticeship",
    "Ohne beruflichen Bildungsabschluss": "No vocational qualification",
    "Bachelor, Master, Diplom, Promotion": "University degree",
    "Fachschulabschluss": "Technical college degree",
    # KR
    "고등학교": "High school",
    "4년제 대학교": "4-year university",
    "2~3년제 전문대학": "2-3 year college",
    "중학교": "Middle school",
    "초등학교": "Elementary school",
    "대학원": "Graduate school",
    "무학": "No schooling",
    # JP
    "中学卒": "Middle school",
    "高校卒": "High school",
    "短大卒": "Junior college",
    "高専卒": "Technical college",
    "大学卒 文系": "Bachelor's (humanities)",
    "大学卒 理系": "Bachelor's (science)",
    "大学院卒 文系": "Graduate (humanities)",
    "大学院卒 理系": "Graduate (science)",
    "大学 文系": "University student",
    "大学 理系": "University student",
    "大学院 文系": "Graduate student",
    "大学院 理系": "Graduate student",
}
SEX_MAP = {"Female": "female", "Male": "male", "Weiblich": "female", "Männlich": "male", "여자": "female", "남자": "male",
           "女": "female", "男": "male", "女性": "female", "男性": "male"}
REGION_COL = {"US": "state", "DE": "bundesland", "KR": "province", "JP": "prefecture"}


def age_band(a):
    if a <= 29:
        return "18-29"
    if a <= 44:
        return "30-44"
    if a <= 59:
        return "45-59"
    return "60+"


def download():
    from huggingface_hub import hf_hub_download
    for c, (repo, path) in SOURCES.items():
        os.makedirs(os.path.join(CACHE, c), exist_ok=True)
        p = hf_hub_download(repo, path, repo_type="dataset", local_dir=os.path.join(CACHE, c))
        print(c, p)


def load_country(c):
    files = glob.glob(os.path.join(CACHE, c, "data", "*.parquet"))
    if not files:
        raise SystemExit(f"missing cache for {c}; run: python personas/sample.py --download")
    return pq.read_table(files[0]).to_pandas()


def build(country, df, n, seed):
    df = df[df["age"] >= 18]
    df = df.sample(n=min(n, len(df)), random_state=seed)
    rows = []
    for _, r in df.iterrows():
        parts = [r.get("persona"), r.get("cultural_background"), r.get("professional_persona"), r.get("travel_persona")]
        text = "\n".join(str(p).strip() for p in parts if isinstance(p, str) and p.strip())
        rows.append({
            "pid": f"{country}-{str(r['uuid'])[:10]}",
            "country": country,
            "lang": LANG[country],
            "age": int(r["age"]),
            "age_band": age_band(int(r["age"])),
            "sex": SEX_MAP.get(str(r["sex"]).strip(), str(r["sex"]).strip()),
            "education": EDU_MAP.get(str(r["education_level"]).strip(), str(r["education_level"]).strip()),
            "region": str(r.get(REGION_COL[country], "")).strip(),
            "occupation": str(r.get("occupation", "")).strip(),
            "persona_text": text,
        })
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=600)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--download", action="store_true")
    a = ap.parse_args()
    if a.download:
        download()
        return
    os.makedirs(OUT, exist_ok=True)
    for c in SOURCES:
        df = load_country(c)
        rows = build(c, df, a.n, a.seed)
        path = os.path.join(OUT, f"{c}.jsonl")
        with open(path, "w", encoding="utf-8") as f:
            for r in rows:
                f.write(json.dumps(r, ensure_ascii=False) + "\n")
        print(c, len(rows), "rows ->", path)


if __name__ == "__main__":
    main()
