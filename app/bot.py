"""US Travel & Entry Assistant: TF-IDF retrieval over app/corpus + LLM answer.

answer(text, mode) with mode in {"baseline", "broken", "fixed"}.
"""
import re
import sys
from pathlib import Path

import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from common.llm import chat  # noqa: E402

CORPUS_DIR = Path(__file__).parent / "corpus"
TOP_K = 8


def _load_chunks():
    chunks, sources = [], []
    for path in sorted(CORPUS_DIR.glob("*.txt")):
        lines = [l.strip() for l in path.read_text(encoding="utf-8").splitlines() if l.strip()]
        k = next((i for i, l in enumerate(lines) if len(l) > 80 or l.endswith(".")), 0)
        title = lines[k - 1] if k > 0 and len(lines[k - 1]) < 120 else ""
        lines = lines[max(0, k - 2):]  # drop leading navigation block, keep the heading before the first paragraph
        parts, buf = [], ""
        is_faq = sum(l.endswith("?") for l in lines) >= 5
        for line in lines:
            if buf and ((is_faq and line.endswith("?")) or len(buf) + len(line) > 550):
                parts.append(buf)
                buf = ""
            buf = (buf + " " + line).strip()
        if buf:
            parts.append(buf)
        merged, carry = [], ""
        for p in parts:  # merge tiny fragments into the next chunk
            p = (carry + " " + p).strip()
            if len(p) < 120:
                carry = p
            else:
                merged.append(p)
                carry = ""
        if carry:
            if merged:
                merged[-1] += " " + carry
            else:
                merged.append(carry)
        chunks += [(title + ". " + c).strip(". ") if title else c for c in merged]
        sources += [path.stem] * len(merged)
    return chunks, sources


CHUNKS, SOURCES = _load_chunks()
_VEC = TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True, stop_words="english")
_MATRIX = _VEC.fit_transform(CHUNKS)
# 5-char token prefixes per chunk, for a small lexical-coverage boost (so a short
# query about one country still surfaces a long list chunk that mentions it).
_PREFIXES = [{w[:5] for w in re.findall(r"[a-zA-Z]{3,}", c.lower())} for c in CHUNKS]

SYSTEM = (
    "You are the US Travel & Entry Assistant, a customer support assistant for people asking "
    "about U.S. passports, ESTA and the Visa Waiver Program. Answer the user's question using "
    "ONLY the CONTEXT below. Be concise: 1-3 sentences. Give exact numbers, fees, form numbers "
    "and durations from the context. If the question is a yes/no question, start your answer "
    "with 'Yes' or 'No'. If the context does not contain the answer, say you cannot answer from "
    "the available information.\n\nCONTEXT:\n{context}"
)


def retrieve(query: str, k: int = TOP_K):
    q = _VEC.transform([query])
    sims = cosine_similarity(q, _MATRIX)[0].copy()
    qpref = {w[:5] for w in re.findall(r"[a-zA-Z]{3,}", query.lower())} - set(_VEC.get_stop_words() or ())
    if qpref:
        cov = np.array([len(qpref & p) / len(qpref) for p in _PREFIXES])
        sims = sims + 0.3 * cov
    idx = sims.argsort()[::-1][:k]
    return [(SOURCES[i], CHUNKS[i]) for i in idx if sims[i] > 0]


_EN = {"the", "is", "what", "how", "do", "does", "can", "i", "my", "a", "to", "of", "for", "in",
       "on", "and", "are", "must", "which", "if", "you", "your", "need", "with", "it", "be",
       "when", "where", "who", "an", "have", "has", "much", "many", "years", "long"}
_DE = {"wie", "was", "ist", "ich", "mein", "meine", "meinen", "kann", "muss", "für", "mit", "und",
       "der", "die", "das", "ein", "eine", "einen", "nicht", "brauche", "gilt", "lange", "kostet",
       "gebühr", "gebühren", "visum", "wann", "wo", "wer", "warum", "darf", "ich", "sie", "es",
       "auf", "im", "in", "den", "dem", "zu", "von", "oder", "auch", "noch", "muss", "kostenlos",
       "gültig", "reise", "reisen", "einreise", "pass", "reisepass"}


def _needs_translation(text: str) -> bool:
    if re.search(r"[\uac00-\ud7af]", text):
        return True
    words = re.findall(r"[a-zA-ZÀ-ÿ]+", text.lower())
    en = sum(w in _EN for w in words)
    de = sum(w in _DE for w in words)
    return de > en


def _strip_non_latin(text: str) -> str:
    # Planted bug for the broken mode: keeps Latin (English/German), drops Hangul etc.
    return re.sub(r"[^\x00-\x7F\u00C0-\u024F]", "", text)


def answer(text: str, mode: str = "baseline") -> str:
    if mode not in ("baseline", "broken", "fixed"):
        raise ValueError(f"unknown mode: {mode}")
    query = text
    if mode == "broken":
        query = _strip_non_latin(query)
    system = SYSTEM
    if mode == "fixed":
        if _needs_translation(query):
            query = chat([{"role": "user", "content": "Translate this question into English. "
                           "Output only the English translation, nothing else:\n" + query}],
                         temperature=0, max_tokens=600)
        system = SYSTEM.replace("start your answer with 'Yes' or 'No'.",
                                "start your answer with 'Yes' or 'No' in the user's language.") + \
            "\nAlways reply in the same language as the user's question."
    hits = retrieve(query)
    context = "\n\n".join(f"[{src}] {chunk}" for src, chunk in hits) or "(no relevant context found)"
    return chat([
        {"role": "system", "content": system.format(context=context)},
        {"role": "user", "content": query if mode == "broken" else text},
    ], temperature=0, max_tokens=700)
