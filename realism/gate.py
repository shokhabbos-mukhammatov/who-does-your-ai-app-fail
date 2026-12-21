"""Realism gate: can a classifier tell synthetic requests from real WildChat users of the same country?
auc(synthetic_texts, country, split="heldout") -> {"auc", "ci95", "n_real", "n_syn"}
AUC ~0.5 = indistinguishable from real users; ~1.0 = trivially fake.
country: "US" | "DE" | "KR" (also accepts "United States", "Germany", "South Korea")."""
from functools import lru_cache
from pathlib import Path
import numpy as np, pandas as pd
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import StratifiedKFold, cross_val_predict
from sklearn.pipeline import make_pipeline

DATA = Path(__file__).parent / "data"
ALIASES = {"united states": "US", "usa": "US", "germany": "DE", "south korea": "KR", "korea": "KR"}


@lru_cache(None)
def _real(code: str, split: str) -> tuple:
    return tuple(pd.read_parquet(DATA / f"{split}_{code}.parquet")["text"])


def _hanley_mcneil(a: float, n1: int, n2: int):
    q1, q2 = a / (2 - a), 2 * a * a / (1 + a)
    se = np.sqrt((a * (1 - a) + (n1 - 1) * (q1 - a * a) + (n2 - 1) * (q2 - a * a)) / (n1 * n2))
    return [float(max(0.0, a - 1.96 * se)), float(min(1.0, a + 1.96 * se))]


def auc(synthetic_texts, country: str, split: str = "heldout", seed: int = 0, real_texts=None) -> dict:
    code = ALIASES.get(country.lower(), country.upper())
    assert split in ("heldin", "heldout"), split
    syn = [str(t) for t in synthetic_texts if str(t).strip()]
    real = [str(t) for t in real_texts] if real_texts is not None else list(_real(code, split))
    n = min(len(syn), len(real))
    assert n >= 10, f"need >=10 synthetic texts, got {len(syn)}"
    rng = np.random.default_rng(seed)  # balance classes by subsampling the bigger side
    real = [real[i] for i in rng.choice(len(real), n, replace=False)]
    syn = [syn[i] for i in rng.choice(len(syn), n, replace=False)]
    X, y = real + syn, np.r_[np.zeros(n), np.ones(n)]
    clf = make_pipeline(TfidfVectorizer(analyzer="char_wb", ngram_range=(2, 5), sublinear_tf=True),
                        LogisticRegression(max_iter=2000))
    cv = StratifiedKFold(min(5, n), shuffle=True, random_state=seed)
    p = cross_val_predict(clf, X, y, cv=cv, method="predict_proba")[:, 1]
    a = float(roc_auc_score(y, p))
    return {"auc": a, "ci95": _hanley_mcneil(a, n, n), "n_real": n, "n_syn": n}
