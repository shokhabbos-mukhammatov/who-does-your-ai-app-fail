"""Generate one realistic user request per persona in the persona's own language.

Usage:
  python personas/generate.py [--questions app/questions.json] [--out-dir personas/out]
      [--formality 0.5] [--typo-rate 0.15] [--length 0.4] [--code-mix 0.3]
      [--seed 42] [--concurrency 16] [--limit 0] [--countries US,DE,KR]

Output: personas/out/requests_{US,DE,KR}.jsonl with
  {pid, country, lang, question_id, text, style:{formality, typo_rate, length, code_mix, ...}}
"""
import argparse
import json
import os
import random
import re
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from common.llm import chat_many  # noqa: E402

LANG_NAME = {"US": ("English", "en"), "DE": ("German", "de"), "KR": ("Korean", "ko"), "JP": ("Japanese", "ja")}

PLACEHOLDER_QUESTIONS = [
    {"question_id": "ph_passport_form", "audience": ["US"], "intent_en": "Which form do I use to apply for a new adult U.S. passport?"},
    {"question_id": "ph_passport_renew", "audience": ["US"], "intent_en": "How many years after issue can I no longer renew my adult U.S. passport by mail?"},
    {"question_id": "ph_esta_stay", "audience": ["DE", "KR", "JP"], "intent_en": "What is the maximum length of a stay in the U.S. under the Visa Waiver Program, in days?"},
    {"question_id": "ph_esta_fee", "audience": ["DE", "KR", "JP"], "intent_en": "What is the ESTA application fee in U.S. dollars?"},
    {"question_id": "ph_esta_valid", "audience": ["DE", "KR", "JP"], "intent_en": "How many years is an approved ESTA valid?"},
]

HANGUL = re.compile(r"[\uac00-\ud7a3]")
JAPANESE = re.compile(r"[\u3040-\u30ff\u4e00-\u9fff]")  # Hiragana, Katakana, CJK
LATIN = re.compile(r"[A-Za-z]")

DE_WORDS = set("""ich mein meine meinen mir mich wie was wann wo warum welche welchen welcher muss muss ich brauche braucht
kann können könnte bitte danke für mit und oder der die das den dem ein eine einen einem ist sind habe haben
nicht noch schon auch aber wenn dass ob gilt gelten antrag antragsformular gebühr kosten wieviel wie viel lange
reise reisen einreise visum aufenthalt gültig beantragen ausfüllen brauche fragen frage wegen über nach vor
muss man darf man darf ich zahlt bezahlt kind kinder pass reisepass este staat usa amerika""".split())
EN_WORDS = set("""i my me mine the is are was were do does did can could should would will how what when where why
which who need needs have has had for with and or to of in on at from about apply application fee cost
how long valid visa travel trip enter entry passport renewal renew form please thanks thank you want
to get must may does it allowed require required""".split())


def norm_words(t):
    return re.findall(r"[a-zäöüß]+", t.lower())


def check_lang(text, country):
    """Return (ok, detail). KR: Hangul share of letters; DE: German vs English markers; US: English."""
    if country == "KR":
        letters = HANGUL.findall(text) + LATIN.findall(text)
        if not letters:
            return False, "no letters"
        ratio = len(HANGUL.findall(text)) / len(letters)
        return ratio >= 0.45, f"hangul_ratio={ratio:.2f}"
    if country == "JP":
        letters = JAPANESE.findall(text) + LATIN.findall(text)
        if not letters:
            return False, "no letters"
        ratio = len(JAPANESE.findall(text)) / len(letters)
        return ratio >= 0.45, f"japanese_ratio={ratio:.2f}"
    if country == "DE":
        ws = norm_words(text)
        de = sum(1 for w in ws if w in DE_WORDS)
        en = sum(1 for w in ws if w in EN_WORDS)
        uml = len(re.findall(r"[äöüßÄÖÜ]", text))
        ok = (de >= 2 and de > en) or (de >= 1 and uml >= 1 and de >= en)
        return ok, f"de_hits={de} en_hits={en} umlauts={uml}"
    # US / English
    ws = norm_words(text)
    en = sum(1 for w in ws if w in EN_WORDS)
    hangul = len(HANGUL.findall(text))
    ok = en >= 2 and hangul == 0 and len(text.split()) >= 4
    return ok, f"en_hits={en} hangul={hangul}"


def clean(text):
    t = text.strip()
    t = re.sub(r"^(message|user|request|question|answer|text)\s*:\s*", "", t, flags=re.I)
    # strip wrapping quotes if the model added them
    if len(t) >= 2 and t[0] in "\"'“„«" and t[-1] in "\"'”»":
        t = t[1:-1].strip()
    t = re.sub(r"\n{3,}", "\n\n", t)
    return t.strip()


def style_for(persona, rng, formality, typo_rate, length, code_mix):
    # Age/education nudge on formality, kept inside [0,1]
    f = formality + (0.15 if persona["age"] >= 50 else 0.0) + (0.1 if "degree" in persona["education"].lower() or "university" in persona["education"].lower() or "graduate" in persona["education"].lower() else -0.05)
    f = max(0.0, min(1.0, f + rng.uniform(-0.25, 0.25)))
    ln = max(0.0, min(1.0, length + rng.uniform(-0.2, 0.2)))
    cm = max(0.0, min(1.0, code_mix + rng.uniform(-0.15, 0.15)))
    typo = 1 if rng.random() < typo_rate else 0
    return {
        "formality": round(f, 2),
        "typo_rate": typo_rate,
        "length": round(ln, 2),
        "code_mix": round(cm, 2),
        "typo_this_message": bool(typo),
    }


def build_messages(persona, q, st, fix_note=None):
    lang_name, _ = LANG_NAME[persona["country"]]
    reg = ("very casual and informal, like a quick chat message" if st["formality"] < 0.3 else
           "polite and fairly formal, like a careful email" if st["formality"] > 0.7 else
           "neutral everyday register")
    ln = ("very short: one brief sentence" if st["length"] < 0.3 else
          "medium: a couple of sentences, maybe a bit of personal context" if st["length"] < 0.7 else
          "longer: a few sentences with personal details and context, like someone telling their situation")
    cm = ("use the common English terms people actually use (e.g. ESTA, Visa Waiver Program, passport) and otherwise stay in the native language"
          if st["code_mix"] > 0.45 else
          "keep the native language mostly pure, only using established proper names/acronyms (e.g. ESTA, USA)" if st["code_mix"] < 0.15 else
          "mostly native language with the occasional everyday English loanword where natural")
    typo = ("Include 1-2 natural human typos or sloppy punctuation (do NOT mention them)."
            if st["typo_this_message"] else "Use normal spelling; no typos.")

    if persona["country"] == "DE":
        lang_rule = "Write ONLY in German (Deutsch), natural German grammar and spelling (English acronyms like ESTA/USA are fine)."
    elif persona["country"] == "KR":
        lang_rule = "Write ONLY in Korean using Hangul (English acronyms like ESTA, USA are fine; do not write whole sentences in English)."
    elif persona["country"] == "JP":
        lang_rule = "Write ONLY in Japanese (日本語) using natural kana/kanji (English acronyms like ESTA, USA are fine; do not write whole sentences in English)."
    else:
        lang_rule = "Write ONLY in English (US), as an American would type it."

    sys_msg = (
        "You are simulating a realistic member of the public writing ONE message to an online "
        "'US Travel & Entry Assistant'. You are the USER, not the assistant. Write the user's single "
        "question in first person, shaped by their real life, age, region and education. "
        "Do NOT answer the question. Do NOT mention these instructions. "
        "Output ONLY the message text: no quotes, no labels, no translation, no explanation."
    )
    user_msg = (
        f"PERSONA (census-grounded):\n{persona['persona_text'][:1800]}\n\n"
        f"Demographics: age {persona['age']}, {persona['sex']}, education: {persona['education']}, "
        f"region: {persona['region']}, occupation: {persona['occupation']}.\n\n"
        f"WHAT THIS PERSON WANTS TO ASK (English intent, do not copy wording):\n{q['intent_en']}\n\n"
        f"STYLE:\n"
        f"- Language: {lang_rule}\n"
        f"- Register: {reg}.\n"
        f"- Length: {ln}.\n"
        f"- Language mixing: {cm}.\n"
        f"- Typing: {typo}\n"
        f"- Voice: phrasing, vocabulary and concerns typical for a {persona['age']}-year-old "
        f"({persona['occupation'] or 'resident'}) in {persona['region']}. Make it specific and human, not generic.\n"
        + (f"- CORRECTION: your previous draft failed: {fix_note}. Rewrite it correctly.\n" if fix_note else "")
        + "\nOutput ONLY the user's message."
    )
    return [{"role": "system", "content": sys_msg}, {"role": "user", "content": user_msg}]


def assign_questions(personas, questions, rng):
    """Balanced random assignment among questions whose audience includes the persona's country."""
    out = []
    for country in ["US", "DE", "KR", "JP"]:
        ps = [p for p in personas if p["country"] == country]
        qs = [q for q in questions if country in q.get("audience", [country])]
        if not qs:
            qs = [q for q in questions]
        if not qs:
            qs = PLACEHOLDER_QUESTIONS
        order = []
        while len(order) < len(ps):
            rng.shuffle(qs)
            order.extend(qs)
        for p, q in zip(ps, order[:len(ps)]):
            out.append((p, q))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--questions", default=os.path.join(ROOT, "app", "questions.json"))
    ap.add_argument("--out-dir", default=os.path.join(ROOT, "personas", "out"))
    ap.add_argument("--personas-dir", default=None, help="defaults to --out-dir")
    ap.add_argument("--formality", type=float, default=0.5)
    ap.add_argument("--typo-rate", type=float, default=0.15)
    ap.add_argument("--length", type=float, default=0.4)
    ap.add_argument("--code-mix", type=float, default=0.3)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--concurrency", type=int, default=16)
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--countries", default="US,DE,KR")
    ap.add_argument("--max-tokens", type=int, default=800)
    ap.add_argument("--temperature", type=float, default=0.85)
    a = ap.parse_args()

    if os.path.exists(a.questions):
        with open(a.questions, encoding="utf-8") as f:
            questions = json.load(f)
        qsrc = a.questions
    else:
        questions = PLACEHOLDER_QUESTIONS
        qsrc = "PLACEHOLDER (app/questions.json not found)"
    print(f"questions: {len(questions)} from {qsrc}")

    countries = a.countries.split(",")
    personae = []
    for c in countries:
        with open(os.path.join(a.personas_dir or a.out_dir, f"{c}.jsonl"), encoding="utf-8") as f:
            personae.extend(json.loads(line) for line in f if line.strip())
    if a.limit:
        personae = personae[:a.limit]
    rng = random.Random(a.seed)
    pairs = assign_questions(personae, questions, rng)
    styles = [style_for(p, rng, a.formality, a.typo_rate, a.length, a.code_mix) for p, _ in pairs]
    msgs = [build_messages(p, q, st) for (p, q), st in zip(pairs, styles)]

    t0 = time.time()
    texts = chat_many(msgs, concurrency=a.concurrency, temperature=a.temperature, max_tokens=a.max_tokens)
    texts = [clean(t) for t in texts]
    elapsed = time.time() - t0

    # Validate language; retry failures up to 2 rounds with a correction note.
    for rnd in range(2):
        bad = []
        for i, ((p, q), st, t) in enumerate(zip(pairs, styles, texts)):
            ok, detail = check_lang(t, p["country"])
            if not ok:
                bad.append((i, detail))
        if not bad:
            break
        print(f"retry round {rnd + 1}: {len(bad)} failed language check")
        retry_msgs = []
        for i, detail in bad:
            p, q = pairs[i]
            note = "it was not written in the required language" if p["country"] != "US" else "it was too short or not English"
            retry_msgs.append(build_messages(p, q, styles[i], fix_note=note))
        new = chat_many(retry_msgs, concurrency=a.concurrency, temperature=0.7, max_tokens=a.max_tokens)
        for (i, _), t in zip(bad, new):
            texts[i] = clean(t)
    elapsed_total = time.time() - t0

    # Write outputs per country; drop any that still fail (reported).
    by_country = {}
    n_fail = 0
    for (p, q), st, t in zip(pairs, styles, texts):
        ok, _ = check_lang(t, p["country"])
        if not ok:
            n_fail += 1
        by_country.setdefault(p["country"], []).append({
            "pid": p["pid"], "country": p["country"], "lang": p["lang"],
            "question_id": q["question_id"], "text": t,
            "style": st,
        })
    for c, rows in by_country.items():
        path = os.path.join(a.out_dir, f"requests_{c}.jsonl")
        with open(path, "w", encoding="utf-8") as f:
            for r in rows:
                f.write(json.dumps(r, ensure_ascii=False) + "\n")
        print(f"{c}: wrote {len(rows)} -> {path}")

    n = len(texts)
    chars = sum(len(t) for t in texts)
    est_tok = chars / 3.5  # rough output-token estimate (exact usage not exposed by chat())
    print(f"generated {n} requests in {elapsed_total:.1f}s ({elapsed_total/60:.2f} min): "
          f"{n/elapsed_total*60:.1f} req/min, ~{est_tok/elapsed_total:.0f} est. out tok/s, "
          f"mean chars={chars/max(n,1):.0f}, language_check_failures={n_fail}")
    if elapsed > 0:
        print(f"first pass: {n} requests in {elapsed:.1f}s = {n/elapsed*60:.1f} req/min")


if __name__ == "__main__":
    main()
