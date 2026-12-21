"""Filter raw WildChat first turns to 'asks a service/assistant for info or help', then split 50/50
held-in / held-out BY USER (hashed_ip) so one person's requests never sit on both sides.
Writes realism/data/{heldin,heldout}_{code}.parquet."""
import hashlib, re
from pathlib import Path
import pandas as pd

DATA = Path(__file__).parent / "data"
SEED = 0

CODE = re.compile(r"```|\bdef |\bimport |#include|\bfunction\s*\(|</?\w+>|\{|\};|=>|SELECT |console\.|print\(|\$\w+|public static")
DROP = re.compile("|".join([
    # creative writing / role-play / jailbreak / text-transformation tasks
    r"\bstory\b", r"\bpoem", r"\blyrics", r"\bfanfic", r"\bscript\b", r"\bessay", r"role.?play", r"\bpretend",
    r"\bact as\b", r"\byou are (a|an|now)\b", r"\bDAN\b", r"jailbreak", r"ignore (all|previous)", r"\bcontinue\b",
    r"\btranslat", r"\brewrite", r"\bparaphrase", r"\bmidjourney", r"\bprompt", r"\bchapter",
    r"Geschichte", r"Gedicht", r"Rollenspiel", r"\btu so\b", r"\bstell dir vor", r"übersetz", r"umschreib", r"\bAufsatz",
    r"\bKapitel", r"\bSongtext",
    "소설", "시를", "시 써", "역할", "롤플레이", "이야기를 써", "가사", "번역", "대본", "줄거리를 써", "프롬프트",
]), re.I)
ASK = re.compile("|".join([
    r"\?", r"\b(how|what|why|where|when|which|who|can|could|is|are|do|does|should|tell me|explain|help|need|recommend|best)\b",
    r"\b(wie|was|warum|wieso|wo|wann|welche[rsnm]?|wer|kann|kannst|können|gibt es|brauche|hilf|erkläre?|muss|soll|empfiehl)\b",
    "어떻게", "뭐", "무엇", "알려", "설명", "왜", "가능", "해야", "방법", "추천", "있나", "인가", "까요", "나요", "어디", "언제", "할까",
]), re.I)


def keep(t: str) -> bool:
    t = t.strip()
    return (10 <= len(t) <= 500 and t.count("\n") <= 4 and not CODE.search(t)
            and not DROP.search(t) and bool(ASK.search(t)))


def heldout_user(ip: str) -> bool:
    return int(hashlib.sha256(f"{SEED}:{ip}".encode()).hexdigest(), 16) % 2 == 1


def main():
    for code in ["US", "DE", "KR"]:
        raw = pd.read_parquet(DATA / f"raw_{code}.parquet")
        raw["text"] = raw["text"].str.strip()
        kept = raw[raw["text"].map(keep)].drop_duplicates("text")
        # one request per user + near-dup removal: heavy users' idiolect otherwise makes
        # real-vs-real AUC ~0.65-0.70 (measured); with this it is ~0.5. One persona = one request too.
        kept = kept.assign(p=kept["text"].str[:25]).drop_duplicates("p").drop_duplicates("hashed_ip").drop(columns="p")
        ho = kept["hashed_ip"].map(heldout_user)
        kept[~ho].to_parquet(DATA / f"heldin_{code}.parquet")
        kept[ho].to_parquet(DATA / f"heldout_{code}.parquet")
        print(f"\n=== {code}: raw {len(raw)}  kept {len(kept)} ({len(kept)/len(raw):.0%})  "
              f"heldin {(~ho).sum()}  heldout {ho.sum()}  users {kept['hashed_ip'].nunique()}")
        for t in kept.sample(10, random_state=SEED)["text"]:
            print("  -", t.replace("\n", " ")[:200])


if __name__ == "__main__":
    assert keep("How do I renew my passport?") and keep("Wie beantrage ich ESTA?") and keep("여권 갱신 방법 알려줘")
    assert not keep("Write a poem about cats?") and not keep("def f(x): return x?") and not keep("hi")
    main()
