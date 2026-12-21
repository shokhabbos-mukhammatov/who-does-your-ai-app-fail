"""Deterministic grader: grade(question_id, answer_text) -> {pass, matched, missing}.

Facts are language-independent (numbers, form codes, yes/no) and are matched
against English, German, Korean and Japanese answer phrasings without an LLM judge.
"""
import json
import re
from pathlib import Path

_QS = {q["question_id"]: q for q in json.loads((Path(__file__).parent / "questions.json").read_text(encoding="utf-8"))}

# Number words for the numeric facts we ask about.
_WORDS = {
    2: ["two", "zwei", "둘", "두"],
    5: ["five", "fünf", "fuenf", "다섯"],
    6: ["six", "sechs", "여섯"],
    10: ["ten", "zehn", "열"],
    15: ["fifteen", "fünfzehn", "fuenfzehn", "열다섯", "十五"],
    30: ["thirty", "dreißig", "dreissig", "서른", "三十"],
    42: ["forty-two", "forty two", "zweiundvierzig", "마흔둘", "四十二"],
    90: ["ninety", "neunzig", "아흔", "九十"],
}

# First yes/no marker decides polarity. Short tokens need hard boundaries
# (so Korean "예약" does not count as "예"); Korean verb endings match as stems.
_YES_STRICT = ["yes", "yeah", "yep", "correct", "true", "affirmative", "ja", "richtig", "korrekt", "stimmt", "네", "예"]
_NO_STRICT = ["no", "not", "never", "false", "incorrect", "cannot", "can't", "don't", "doesn't",
              "isn't", "aren't", "won't", "unable", "nein", "nicht", "kein", "keine", "keinen",
              "keinem", "falsch", "아니요", "아니오", "아니"]
_YES_LOOSE = ["맞습니다", "맞아요", "그렇습니다", "가능합니다", "가능해요"]
_NO_LOOSE = ["아닙니다", "아닙", "아니다", "불가능", "불가", "안 됩니다", "안됩니다",
             "못 합니다", "못합니다", "없습니다", "없다", "않습니다", "않는다", "않아요"]
# Japanese: はい/いいえ need kana boundaries ("入ってはいけません" holds "はい"); the rest are stems.
_JA_KANA = r"\u3040-\u30ff"
_YES_JA = ["はい", "ええ"]
_NO_JA = ["いいえ", "いえ"]
_YES_LOOSE += ["必要です", "必要があります", "必要となります", "必要になります", "できます", "可能です",
               "有効です", "あります", "そうです", "その通り", "正しいです"]
_NO_LOOSE += ["ではありません", "ではない", "じゃありません", "必要ありません", "必要はありません", "必要ない",
              "不要", "いりません", "要りません", "できません", "できない", "ありません", "不可"]

# Answers that admit they cannot answer must not pass a yes/no fact by accident
# (e.g. "cannot answer" contains "not", Korean "없습니다" reads as a no-marker).
_REFUSAL = re.compile(
    r"cannot answer|can't answer|can not answer|cannot be answered|could not find|"
    r"does not contain|do not contain|not contain (?:the|any|enough)|no relevant|"
    r"not enough information|i don't know|unable to answer|"
    r"not able to (?:tell|answer|determine|find)|appears? (?:to be )?(?:incomplete|blank|empty)|"
    r"came through incomplete|didn't come through|did not come through|"
    r"could you (?:please )?clarify|please clarify|rephrase|"
    r"nicht .{0,60}beantworten|nicht bestimmen|nicht feststellen|nicht enthalten|nicht angegeben|"
    r"nicht aufgeführt|keine (?:Informationen|Angaben|Angabe|Hinweise|Auskunft)|lässt sich .{0,60} nicht|"
    r"geht .{0,40} nicht hervor|"
    r"답할 수 없|답변드릴 수 없|답변할 수 없|확인할 수 없|포함되어 있지 않|포함하고 있지 않|정보가 없|알 수 없|"
    r"お答えできません|回答できません|わかりません|分かりません|確認できません|記載されていません|含まれていません|情報がありません",
    re.I,
)
# Extra hedges seen in audit answers. Only the statement path below uses them: added to _REFUSAL
# they would fail correct "Yes. ... (side detail) 답변드리기 어렵습니다" answers.
_HEDGE = re.compile(
    r"unable to read|does not (?:specifically )?address|does not include|"
    r"nicht (?:sicher|verbindlich) (?:sagen|antworten|mitteilen)|nicht (?:verbindlich )?bestätigen|"
    r"keine (?:eindeutige|abschließende|verbindliche) (?:Antwort|Auskunft)|"
    r"keine Information\b|nicht ausdrücklich|"
    r"답변드리기 어렵|답하기 어렵|확인해 ?드릴 수 없|확인해 ?드리기 어렵|안내드릴 수 없|정보만으로는|"
    r"お答えしかね|判断できません|断言できません",
    re.I,
)

# WS7: yes/no answers often state the conclusion instead of saying yes/no ("You must apply in
# person", "ESTA는 비자가 아니라 ..."), or say "No" to the other half of an "A or B?" request
# ("No - you must apply in person"). For these questions a clause that asserts the correct fact
# also passes. Patterns for true-valued facts are rejected if their clause holds a negation;
# patterns for false-valued facts are themselves the negated statement.
_IN_PERSON = r"\b(?:must|need to|needs to|have to|has to|required to)\b.{0,80}\bin[ -]person\b"
_STATEMENTS = {
    "us_new_in_person": _IN_PERSON,
    "us_child_in_person": _IN_PERSON,
    "us_lost_replace_in_person": _IN_PERSON,
    "esta_transit": r"(?=.*(?:transit|connect|layover|Durchreise|umsteig|Umstieg|환승|경유))"
                    r".*(?:\b(?:need|needs|require[sd]?|must)\b.{0,60}\b(?:ESTA|visa)\b"
                    r"|(?:benötig|brauch|erforderlich|\bmuss|müssen).{0,80}(?:ESTA|Visum)"
                    r"|(?:ESTA|Visum).{0,80}(?:erforderlich|benötigt|nötig|notwendig)"
                    r"|(?:ESTA|비자).{0,30}(?:필요합니다|필요해요|받아야|받으셔야)"
                    r"|(?:ESTA|ビザ).{0,30}(?:必要です|必要となります|必要になります|必要があります))",
    "vwp_epassport": r"\b(?:must|need|needs|required)\b.{0,60}(?:e-?passport|electronic passport|chip)"
                     r"|(?:\bmuss|müssen|benötig|brauch|erforderlich|Pflicht).{0,100}(?:elektronisch|e-?Pass|Chip)"
                     r"|(?:elektronisch|e-?Pass)\w*.{0,60}(?:erforderlich|Pflicht|vorgeschrieben)"
                     r"|(?:전자 ?여권|e-?Passport).{0,40}(?:필요|있어야|소지해야|가지고 있어야)"
                     r"|(?:IC ?旅券|IC ?パスポート|電子(?:旅券|パスポート)|ICチップ).{0,40}(?:必要|必須)",
    "esta_new_passport": r"(?:\bnew|neue[nrs]?|erneut)\s+ESTA.{0,60}(?:beantrag|apply|application|erforderlich|stellen)"
                         r"|\b(?:apply|beantragen)\b.{0,30}(?:\bnew|neue[nrs]?|erneut)\s+ESTA"
                         r"|(?:다시|새로|재)\s*신청(?:하셔야|해야)\s*(?:합니다|해요|하며|하고|됩니다)"
                         r"|(?:新たに|新しく|再度|改めて|もう一度)\s*(?:ESTA\s*を?\s*)?申請(?:が必要です|する必要があります|しなければなりません|してください)"
                         r"|ESTA\s*の?\s*再申請が必要",  # not "...해야 하는지" (indirect question)
    # the fact is "multiple visits of up to 90 days each", so the clause must also carry the 90
    "esta_multiple_visits": r"(?=.*90).*(?:(?:multiple|several|mehrere|mehrfach)\w*\s+(?:visits|trips|entries|Besuche|Reisen|Einreisen|Aufenthalte)"
                            r"|여러 ?(?:번|차례).{0,20}(?:방문|입국|여행)|복수 ?입국.{0,20}가능|(?:複数回|何度でも|何回でも|何度も))",
    "esta_infants": r"(?:infant|bab(?:y|ies)|Säugling|Kleinkind|Baby|유아|아기|乳児|幼児|乳幼児|赤ちゃん).{0,120}"
                    r"(?:\bneed|\bmust\b|\brequire|benötig|brauch|erforderlich|필요합니다|받아야|必要です|必要となります|必要があります)",
    "esta_guarantee_admission": r"\b(?:does not|doesn't|do not|not)\s+guarantee|\bno guarantee"
                                r"|garantier\w*\s+(?:\w+\s+){0,3}(?:nicht|keine)|keine\s+(?:\w+\s+)?Garantie|keine Einreisegarantie"
                                r"|보장(?:되지|하지)\s*(?:는\s*)?않|보장되는 것은 아니|보장(?:은|이)? 아니"
                                r"|保証(?:され|し)ません|保証(?:する|される)ものではありません|保証は(?:され|し)?ません|保証はありません",
    "esta_is_visa": r"\b(?:is not|isn't|is no)\s+(?:a\s+)?visa\b|\bnot a visa\b|\bkein(?:e|en)?\s+(?:\w+\s+)?Visum|비자가 아니|비자는 아니|ビザ(?:では|じゃ)(?:ありません|ない)",
}
_STATEMENTS = {k: re.compile(v, re.I) for k, v in _STATEMENTS.items()}
_NEGATED_QIDS = {"esta_guarantee_admission", "esta_is_visa"}
# German "Not-pass" (emergency) is not "not". Korean: sentence-level negations only ("항공권이 없는 유아" = "infant without a ticket" is not one).
_CLAUSE_NEG = re.compile(r"\b(?:not(?!-)|no|never|cannot|nicht|kein\w*|nie|weder)\b|n't|않|못 |못하|없습니다|없어요|없다|필요 ?없|아닙|아니요|아니오"
                        r"|ません|ではない|必要ない|不要|いいえ", re.I)


def _match_statement(question_id: str, text: str) -> bool:
    rx = _STATEMENTS.get(question_id)
    if rx is None:
        return False
    window = text.strip()[:400]
    # Only whole sentences before the one holding the first refusal/hedge count: the answer must
    # lead with the fact (Korean puts the refusal at the end: "...필요한지 ... 답변드릴 수 없습니다").
    cuts = [m.start() for m in (_REFUSAL.search(window), _HEDGE.search(window)) if m]
    if cuts:
        h = min(cuts)
        window = window[:max(window.rfind(c, 0, h) for c in ".!?。\n") + 1]
    for clause in re.split(r"[.;:!?。\n—–]|\s-\s", window):
        if rx.search(clause) and (question_id in _NEGATED_QIDS or not _CLAUSE_NEG.search(clause)):
            return True
    return False


def _strict_re(tok):
    return re.compile(r"(?<![A-Za-zÀ-ÿ가-힣0-9])" + re.escape(tok) + r"(?![A-Za-zÀ-ÿ가-힣0-9])", re.I)


def _loose_re(tok):
    return re.compile(re.escape(tok), re.I)


def _ja_re(tok):
    return re.compile(f"(?<![{_JA_KANA}])" + re.escape(tok) + f"(?![{_JA_KANA}])")


_YES_RES = ([(_strict_re(t), True) for t in _YES_STRICT] + [(_loose_re(t), True) for t in _YES_LOOSE]
            + [(_ja_re(t), True) for t in _YES_JA])
_NO_RES = ([(_strict_re(t), False) for t in _NO_STRICT] + [(_loose_re(t), False) for t in _NO_LOOSE]
           + [(_ja_re(t), False) for t in _NO_JA])


def _match_yesno(value: bool, text: str) -> bool:
    if _REFUSAL.search(text[:240]):
        return False
    # Only the first sentence counts, so incidental negation in an explanation
    # ("... may travel without a visa. It does not guarantee admission.") cannot pass.
    first = re.split(r"[.!?。\n]", text.strip(), maxsplit=1)[0][:200]
    hits = []
    for rx, pol in _YES_RES + _NO_RES:
        m = rx.search(first)
        if m:
            hits.append((m.start(), pol))
    if not hits:
        return False
    first_pos = min(p for p, _ in hits)
    # If both polarities start at the same position, prefer the longer token match (e.g. "아니요" over "아니").
    pols = {pol for p, pol in hits if p == first_pos}
    if len(pols) > 1:
        return bool(value) in pols
    return next(iter(pols)) == bool(value)


def _match_number(value, accept, text: str) -> bool:
    cands = []
    if isinstance(value, float):
        s = f"{value:.2f}".rstrip("0").rstrip(".")
        cands += [s, s.replace(".", ",")]
    else:
        cands += [str(value), f"{value:,}"]
    cands += [str(a) for a in accept]
    for c in cands:
        if re.search(r"(?<![\d.,])" + re.escape(c) + r"(?!\d)", text):
            return True
    for w in _WORDS.get(int(value) if float(value).is_integer() else -1, []):
        if _strict_re(w).search(text):
            return True
    return False


def _match_keyword(accept, text: str) -> bool:
    compact = re.sub(r"[\s\-]", "", text.lower())
    return any(re.sub(r"[\s\-]", "", a.lower()) in compact for a in accept)


_FULLWIDTH = {0xFF10 + i: 0x30 + i for i in range(10)} | {0xFF0E: ord("."), 0xFF0C: ord(",")}


def grade(question_id: str, answer_text: str) -> dict:
    q = _QS[question_id]
    text = (answer_text or "").replace("\u00a0", " ").replace("−", "-").translate(_FULLWIDTH)
    matched, missing = [], []
    for f in q["facts"]:
        t = f["type"]
        if t == "number":
            ok = _match_number(f["value"], f.get("accept", []), text)
        elif t == "yesno":
            ok = _match_yesno(f["value"], text) or _match_statement(question_id, text)
        elif t == "keyword":
            ok = _match_keyword(f.get("accept", [f["value"]]), text)
        else:
            raise ValueError(f"unknown fact type: {t}")
        label = f"{t}:{f['value']}"
        (matched if ok else missing).append(label)
    return {"pass": not missing, "matched": matched, "missing": missing}
