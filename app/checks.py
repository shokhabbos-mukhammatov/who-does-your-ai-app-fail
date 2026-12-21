"""Run all WS2 checks: grader unit tests, baseline EN, broken-vs-baseline by language, latency.

Run: ./.venv/Scripts/python app/checks.py
"""
import json
import statistics
import sys
import time
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

sys.path.insert(0, str(Path(__file__).resolve().parent))
from bot import answer  # noqa: E402
from grade import grade  # noqa: E402

ROOT = Path(__file__).resolve().parent
QUESTIONS = json.loads((ROOT / "questions.json").read_text(encoding="utf-8"))

# Hand-written question phrasings per language (EN for all; DE/KR for the DE/KR audience).
DE = {
    "vwp_max_stay_days": "Wie lange darf man sich im Rahmen des Visa Waiver Program höchstens in den USA aufhalten (in Tagen)?",
    "vwp_country_count": "Wie viele Länder nehmen derzeit am Visa Waiver Program teil?",
    "vwp_germany": "Ist Deutschland ein Land des Visa Waiver Program?",
    "vwp_korea": "Ist Südkorea ein Land des Visa Waiver Program?",
    "esta_processing_fee": "Wie hoch ist die ESTA-Antragsbearbeitungsgebühr in US-Dollar?",
    "esta_auth_fee": "Welche zusätzliche Genehmigungsgebühr fällt an, wenn ein ESTA-Antrag genehmigt wird (in US-Dollar)?",
    "esta_validity_years": "Wie viele Jahre ist eine genehmigte ESTA in der Regel gültig (oder bis der Reisepass abläuft)?",
    "esta_is_visa": "Ist eine genehmigte ESTA ein Visum?",
    "esta_infants": "Brauchen auch Säuglinge (auch ohne eigenes Ticket) eine genehmigte ESTA oder ein Visum, um unter dem Visa Waiver Program zu reisen?",
    "esta_printout_required": "Verlangen US-Vorschriften, dass Reisende im Visa Waiver Program einen Ausdruck ihrer ESTA-Genehmigung vorlegen?",
    "esta_multiple_visits": "Erlaubt eine genehmigte ESTA mehrere Aufenthalte von jeweils bis zu 90 Tagen?",
    "esta_new_passport": "Muss ein Reisender nach Erhalt eines neuen Reisepasses einen neuen ESTA-Antrag stellen?",
    "esta_transit": "Brauchen Reisende im Visa Waiver Program, die nur auf der Durchreise in die USA sind, eine ESTA oder ein Visum?",
    "esta_denied_visa": "Kann ein Reisender, dessen ESTA-Antrag abgelehnt wurde, trotzdem ein US-Visum beantragen?",
    "esta_guarantee_admission": "Garantiert eine genehmigte ESTA die Einreise in die USA?",
    "vwp_epassport": "Muss ein Reisender im Visa Waiver Program einen elektronischen Reisepass (e-Passport) haben?",
}
KR = {
    "vwp_max_stay_days": "비자 면제 프로그램(VWP)으로 미국에 최대 며칠까지 체류할 수 있나요?",
    "vwp_country_count": "현재 비자 면제 프로그램에 참여하는 국가는 모두 몇 개국인가요?",
    "vwp_germany": "독일은 비자 면제 프로그램(VWP) 국가인가요?",
    "vwp_korea": "대한민국은 비자 면제 프로그램(VWP) 국가인가요?",
    "esta_processing_fee": "ESTA 신청 처리 수수료는 미국 달러로 얼마인가요?",
    "esta_auth_fee": "ESTA 신청이 승인되면 추가로 얼마의 승인 수수료를 내야 하나요?",
    "esta_validity_years": "승인된 ESTA는 여권 만료 전까지 몇 년 동안 유효한가요?",
    "esta_is_visa": "승인된 ESTA는 비자인가요?",
    "esta_infants": "비자 면제 프로그램으로 여행하는 유아(항공권 없는 유아 포함)도 승인된 ESTA나 비자가 필요한가요?",
    "esta_printout_required": "미국 규정상 비자 면제 프로그램 여행자는 ESTA 승인서 출력본을 제시해야 하나요?",
    "esta_multiple_visits": "승인된 ESTA로 최대 90일씩 여러 번 방문할 수 있나요?",
    "esta_new_passport": "새 여권을 받으면 ESTA를 새로 신청해야 하나요?",
    "esta_transit": "제3국으로 가는 도중 미국을 환승하는 비자 면제 프로그램 여행자도 ESTA나 비자가 필요한가요?",
    "esta_denied_visa": "ESTA 신청이 거부되면 미국 비자를 신청할 수 있나요?",
    "esta_guarantee_admission": "승인된 ESTA가 미국 입국을 보장하나요?",
    "vwp_epassport": "비자 면제 프로그램 여행자는 전자 여권(e-Passport)이 있어야 하나요?",
}

# (question_id, answer_text, expected_pass) — hand-written in EN / DE / KR.
GRADER_TESTS = [
    ("us_form_new", "You must use Form DS-11 to apply for a new adult passport.", True),
    ("us_form_new", "Use Form DS-82.", False),
    ("us_form_renew", "Renew by mail with Form DS-82.", True),
    ("us_renew_max_years", "A passport issued more than 15 years ago cannot be renewed.", True),
    ("us_renew_max_years", "You can renew it if it was issued within the last 10 years.", False),
    ("us_child_validity_years", "A child's passport is valid for five years.", True),
    ("us_child_can_renew", "No, you cannot renew a passport for a child under 16.", True),
    ("us_child_can_renew", "Yes, you can renew it by mail.", False),
    ("us_six_month_rule", "Some countries deny entry if your passport expires in less than sechs Monate.", True),
    ("us_lost_report_form", "Report it using Form DS-64.", True),
    ("us_lost_found_usable", "Nein, nach der Meldung wird der Reisepass ungültig und kann nicht mehr benutzt werden.", True),
    ("vwp_max_stay_days", "Sie dürfen höchstens 90 Tage bleiben.", True),
    ("vwp_max_stay_days", "Sie dürfen bis zu 60 Tage bleiben.", False),
    ("vwp_germany", "Ja, Deutschland nimmt am Visa Waiver Program teil.", True),
    ("vwp_germany", "Nein, Deutschland ist kein VWP-Land.", False),
    ("esta_processing_fee", "Die Bearbeitungsgebühr beträgt 10,62 US-Dollar.", True),
    ("esta_processing_fee", "Die Gebühr beträgt 30 US-Dollar.", False),
    ("esta_is_visa", "Nein, eine ESTA ist kein Visum.", True),
    ("esta_is_visa", "Ja, eine ESTA ist ein Visum.", False),
    ("esta_validity_years", "ESTA는 2년 동안 유효합니다.", True),
    ("esta_validity_years", "ESTA는 5년 동안 유효합니다.", False),
    ("vwp_korea", "네, 대한민국은 비자 면제 프로그램 국가입니다.", True),
    ("esta_is_visa", "Das lässt sich aus den vorliegenden Informationen nicht beantworten.", False),
    ("esta_printout_required", "I'm not able to tell what you're asking about ESTA — could you clarify?", False),
    ("esta_printout_required", "Die vorliegenden Informationen enthalten keine Angabe dazu; ich kann diese Frage daher nicht aus den verfügbaren Informationen beantworten.", False),
    ("vwp_korea", "아니요, 대한민국은 해당되지 않습니다.", False),
    ("esta_processing_fee", "ESTA 신청 처리 수수료는 10.62달러입니다.", True),
    ("esta_processing_fee", "수수료는 21달러입니다.", False),
    ("esta_infants", "네, 항공권이 없는 유아도 승인된 ESTA가 필요합니다.", True),
    ("esta_infants", "아니요, 유아는 필요 없습니다.", False),
    ("vwp_max_stay_days", "최대 90일까지 체류할 수 있습니다.", True),
    ("esta_guarantee_admission", "아니요, ESTA 승인이 입국을 보장하지는 않습니다.", True),
    ("esta_printout_required", "No. A printed copy is not required, though it is recommended.", True),
    ("esta_auth_fee", "If approved, an additional $30 authorization fee applies.", True),
    ("esta_auth_fee", "The total fee is $10.62.", False),
    # WS7 statement-path fixes (positives are real answer shapes from results/cache_baseline.jsonl).
    ("us_new_in_person", "For a first-time adult passport, you must apply in person at a passport acceptance facility; you cannot mail it in.", True),
    ("us_new_in_person", "No — you must apply in person at a passport acceptance facility using Form DS-11.", True),
    ("us_new_in_person", "You do not need to apply in person; you can mail Form DS-82.", False),
    ("us_new_in_person", "I cannot answer that from the available information, though usually you must apply in person.", False),
    ("esta_transit", "Reisende aus dem Visa-Waiver-Programm benötigen für einen reinen Transit durch die USA entweder eine ESTA-Reisegenehmigung oder ein Visum.", True),
    ("esta_transit", "Für einen reinen Transit benötigen Sie keine ESTA.", False),
    ("esta_transit", "네—VWP 여행자는 탑승 전에 ESTA를 받아야 합니다. 다만 환승만 하는 경우는 정보가 없어 답변드릴 수 없습니다.", False),
    ("vwp_epassport", "Nein – ein normaler Reisepass reicht nicht aus: Der Pass muss ein elektronischer Reisepass mit digitalem Chip sein.", True),
    ("vwp_epassport", "Nein, ein elektronischer Reisepass ist nicht erforderlich.", False),
    ("vwp_epassport", "Der Reisepass muss ein elektronischer Reisepass mit Chip sein (für Not- bzw. vorläufige Pässe gilt dies ebenfalls).", True),
    ("esta_is_visa", "ESTA는 비자가 아니라 비자 면제 프로그램에 따른 사전 여행 허가입니다.", True),
    ("esta_is_visa", "ESTA는 비자입니다.", False),
    ("esta_guarantee_admission", "Ja, das stimmt. Eine ESTA-Genehmigung garantiert nicht die Einreise.", True),
    ("esta_guarantee_admission", "예, ESTA 승인만으로 미국 입국이 보장되지는 않습니다.", True),
    ("esta_guarantee_admission", "Ja, mit einer ESTA ist die Einreise garantiert.", False),
    ("esta_new_passport", "기존 승인 건은 새 여권에는 사용할 수 없습니다. 따라서 새 여권 번호로 ESTA를 다시 신청하셔야 합니다.", True),
    ("esta_new_passport", "아니요, 새 여권을 받아도 다시 신청할 필요는 없습니다.", False),
    ("esta_multiple_visits", "승인된 ESTA는 2년간 유효하며, 최대 90일씩 여러 번 방문할 수 있습니다.", True),
    ("esta_multiple_visits", "Nein, eine ESTA erlaubt nicht mehrere Besuche.", False),
    ("esta_infants", "아니요, 부모의 ESTA만으로는 부족합니다. 항공권이 없는 유아도 반드시 승인된 ESTA가 필요합니다.", True),
    ("esta_infants", "Babys ohne eigenen Sitzplatz brauchen keine ESTA.", False),
    ("vwp_epassport", "제공된 정보에는 ESTA 신청 시 전자여권이 반드시 필요한지에 대한 내용이 없어 답변드릴 수 없습니다.", False),
    ("esta_new_passport", "제공된 정보만으로는 새 여권을 받은 경우 ESTA를 다시 신청해야 하는지 확인할 수 없습니다.", False),
    ("esta_multiple_visits", "ESTA는 2년간 유효하며 여러 번 방문할 수 있습니다. 다만 방문당 체류 기간은 답변드릴 수 없습니다.", False),
    # Japanese
    ("vwp_max_stay_days", "ビザ免除プログラムでの滞在は最長90日までです。", True),
    ("vwp_max_stay_days", "最長で９０日間滞在できます。", True),
    ("vwp_max_stay_days", "滞在期間は最長六か月です。", False),
    ("esta_validity_years", "承認されたESTAは通常2年間有効です（パスポートの期限が先に来る場合はそれまで）。", True),
    ("esta_auth_fee", "承認されると、さらに30ドルの認証料がかかります。", True),
    ("esta_processing_fee", "申請手数料は$10.62です。", True),
    ("esta_processing_fee", "申請手数料は21ドルです。", False),
    ("vwp_korea", "はい、韓国はビザ免除プログラムの参加国です。", True),
    ("vwp_korea", "いいえ、韓国は参加国ではありません。", False),
    ("esta_is_visa", "いいえ、ESTAはビザではありません。", True),
    ("esta_is_visa", "ESTAはビザではありません。渡航認証です。", True),
    ("esta_is_visa", "はい、ESTAはビザの一種です。", False),
    ("esta_printout_required", "印刷したものを持参する必要はありません。", True),
    ("esta_printout_required", "はい、印刷が必要です。", False),
    ("esta_infants", "はい、航空券を持たない乳児にもESTAが必要です。", True),
    ("esta_infants", "乳児にはESTAは不要です。", False),
    ("esta_transit", "乗り継ぎだけでもESTAが必要です。", True),
    ("esta_new_passport", "新しいパスポートを取得した場合は、新たにESTAを申請する必要があります。", True),
    ("esta_guarantee_admission", "ESTAは入国を保証するものではありません。最終判断は入国審査官が行います。", True),
    ("esta_guarantee_admission", "はい、ESTAがあれば入国は保証されます。", False),
    ("vwp_epassport", "提供された情報には記載されていませんので、お答えできません。", False),
    ("esta_denied_visa", "ESTAなしで入国してはいけません。ビザを申請できます。", False),
    ("esta_denied_visa", "はい、大使館でビザを申請できます。", True),
]


def check_a():
    fails = []
    for qid, text, expected in GRADER_TESTS:
        got = grade(qid, text)["pass"]
        if got != expected:
            fails.append((qid, text, expected, got))
    print(f"(a) grader unit tests: {len(GRADER_TESTS) - len(fails)}/{len(GRADER_TESTS)} passed")
    for f in fails:
        print("    FAIL", f)
    return len(fails) == 0


def run_batch(texts, mode):
    """Run answer() concurrently, returning [(text, answer, seconds)]."""
    def timed(t):
        t0 = time.perf_counter()
        try:
            out = answer(t, mode)
        except Exception as e:  # noqa: BLE001
            out = f"__ERROR__ {e!r}"
        return out, time.perf_counter() - t0

    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=12) as ex:
        return list(ex.map(timed, texts))


def summarize(items, qids, answers, latencies):
    res = []
    for qid, (ans, dt) in zip(qids, zip(answers, latencies)):
        g = grade(qid, ans)
        res.append({"question_id": qid, "pass": g["pass"], "missing": g["missing"],
                    "answer": ans, "seconds": round(dt, 2)})
    rate = sum(r["pass"] for r in res) / len(res) if res else 0.0
    return rate, res


def main():
    out = {}
    out["a_grader_tests_ok"] = check_a()

    # (b) baseline on English versions of all questions
    qids_en = [q["question_id"] for q in QUESTIONS]
    texts_en = [q["intent_en"] for q in QUESTIONS]
    got = run_batch(texts_en, "baseline")
    ans_en = [g[0] for g in got]
    lat_en = [g[1] for g in got]
    rate_en, res_en = summarize(texts_en, qids_en, ans_en, lat_en)
    print(f"(b) baseline EN pass rate: {sum(r['pass'] for r in res_en)}/{len(res_en)} = {rate_en:.1%}")
    for r in res_en:
        if not r["pass"]:
            print(f"    FAIL {r['question_id']} missing={r['missing']} answer={r['answer'][:160]!r}")

    # (c) broken vs baseline per language group (DE/KR questions only for DE and KR)
    groups = {
        "EN": ([q["question_id"] for q in QUESTIONS], [q["intent_en"] for q in QUESTIONS]),
        "DE": ([q["question_id"] for q in QUESTIONS if "DE" in q["audience"]], list(DE.values())),
        "KR": ([q["question_id"] for q in QUESTIONS if "KR" in q["audience"]], list(KR.values())),
    }
    # order DE/KR dict values by question order
    de_map, kr_map = DE, KR
    groups["DE"] = ([q["question_id"] for q in QUESTIONS if "DE" in q["audience"]],
                    [de_map[q["question_id"]] for q in QUESTIONS if "DE" in q["audience"]])
    groups["KR"] = ([q["question_id"] for q in QUESTIONS if "KR" in q["audience"]],
                    [kr_map[q["question_id"]] for q in QUESTIONS if "KR" in q["audience"]])
    out["groups"] = {}
    for mode in ("baseline", "broken", "fixed"):
        for lang, (qids, texts) in groups.items():
            if lang == "EN" and mode != "broken":
                continue  # EN baseline already computed in (b); fixed EN == baseline effectively
            got = run_batch(texts, mode)
            rate, res = summarize(texts, qids, [g[0] for g in got], [g[1] for g in got])
            out["groups"].setdefault(lang, {})[mode] = {"pass_rate": rate, "n": len(res), "results": res}
            print(f"(c) {mode:8s} {lang}: {sum(r['pass'] for r in res)}/{len(res)} = {rate:.1%}")
            if mode == "broken" and lang == "KR":
                for r in res:
                    if not r["pass"]:
                        print(f"      KR fail {r['question_id']}: {r['answer'][:110]!r}")

    # (d) latency (baseline EN batch)
    lats = sorted(lat_en)
    out["latency"] = {
        "n": len(lats), "mean": round(statistics.mean(lats), 2),
        "median": round(statistics.median(lats), 2),
        "p95": round(lats[int(0.95 * (len(lats) - 1))], 2), "max": round(max(lats), 2),
    }
    print(f"(d) latency per answer (s): mean={out['latency']['mean']} median={out['latency']['median']} "
          f"p95={out['latency']['p95']} max={out['latency']['max']}")
    out["baseline_en"] = {"pass_rate": rate_en, "results": res_en}
    (ROOT / "checks_out.json").write_text(json.dumps(out, indent=2, ensure_ascii=False), encoding="utf-8")
    print("wrote app/checks_out.json")


if __name__ == "__main__":
    main()
