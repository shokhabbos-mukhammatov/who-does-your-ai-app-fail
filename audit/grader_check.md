# Grader audit (WS7)

Question: when the deterministic grader (`app/grade.py`) fails a baseline conversation, was the answer
actually wrong, or did the grader miss a correct answer (a *false fail*)?

Reproduce: `./.venv/Scripts/python audit/grader_check.py` (sample and LLM check),
`--regrade` (re-score the stored sample with the current grader, no LLM),
`--fresh` (held-out sample of conversations the current grader still fails),
`--rewrite-results` (re-grade `results/cache_{mode}.jsonl` → `results/audit_{mode}.json`, meta kept).
Then run `audit/checks.py`. No new bot calls were made.

## Method
- **Sample:** failed baseline conversations, `random.Random(7)`: US 15, DE 30, KR 30 (n=75). Stored in `results/grader_check_sample.json`.
- **LLM checker:** `deepseek-v4p1-flash-1214-ultrafast` via `common.llm.chat_many`, temperature 0. It acts as a strict bilingual
  EN/DE/KR checker with a rubric: refusals, hedges and wrong numbers don't count, and a yes/no fact counts only if the conclusion
  matches. Output is JSON `{has_all_facts, which_missing, note}`, and all 75 outputs parsed.
- **Human check:** I read all 75 answers myself, not only the 10 per country required. Final label = my label.
  The LLM and I agreed on 70/75. All 5 disagreements are the same pattern: the persona asks "A **or** B?"
  ("in person, **or can I mail it**?", "e-Passport, **oder reicht** mein alter Pass?"), and the bot answers "No — you must apply in person" /
  "Nein – … muss ein elektronischer Reisepass … sein". The strict LLM read the leading "No" as the wrong polarity. I count these as correct answers.
- **Held-out check of the fix:** a fresh sample (`random.Random(8)`) of conversations that still fail **after** the fix:
  US 7 (the entire remaining US failure set), DE 30, KR 30. LLM-checked and eyeballed (`results/grader_check_fresh.json`).

## False-fail rate (share of grader failures that were actually correct answers), Wilson 95% CI

| Country | n | Before fix | After fix (same sample, in-sample) | After fix (fresh held-out sample) |
|---|---|---|---|---|
| US | 15 | **11/15 = 73%** [48%, 89%] | 0/15 [0%, 20%] | 0/7 [0%, 35%] |
| DE | 30 | **3/30 = 10%** [3.5%, 26%] | 0/30 [0%, 11%] | 1/30 → 0/30 after the "Not-" fix below [0%, 11%] |
| KR | 30 | **0/30 = 0%** [0%, 11%] | 0/30 [0%, 11%] | 0/30 [0%, 11%] |

The in-sample "after" column is optimistic, because the patterns were written while looking at these answers. The held-out column is the honest one.

**The DE/KR gap is not a grader artifact.** Nearly all DE/KR failures (and all US `us_renew_max_years` failures) are genuine
refusals ("Die vorliegenden Informationen enthalten keine Angaben…", "제공된 정보에는 … 없어 답변드릴 수 없습니다"):
the English-only retrieval misses the passage. I found no Korean number-word, German decimal-comma or "Republic of Korea"
misses. Number facts were never the problem in the sample.

## Systematic misses found → fixes (`app/grade.py`, deterministic, no LLM)
The miss was **yes/no phrasing**. The grader decided polarity from the first yes/no token of the first sentence, so it missed:
1. **Conclusions stated without a yes/no token.** "For a first-time adult passport, you **must apply in person**…" (US, 15 baseline
   failures, all false), "ESTA는 **비자가 아니라** 사전 여행 허가입니다", "Reisende … **benötigen** für einen reinen Transit … ESTA oder Visum".
2. **"No/Nein" answering the second half of an "A or B?" request**, followed by the correct fact ("No — you must apply in person";
   "Nein – … muss ein elektronischer Reisepass … sein").
3. **"Yes/Ja/네" confirming a negatively phrased question.** "Ja, das stimmt. Eine ESTA-Genehmigung **garantiert nicht** die Einreise",
   "예, ESTA 승인만으로 입국이 **보장되지는 않습니다**". The fact is *false* and the answer is right, but the leading "Ja" read as *true*.

Fix: `_match_statement()` adds a second way to pass, only for the 10 yes/no questions where misses were seen
(`us_new_in_person`, `us_child_in_person`, `us_lost_replace_in_person`, `esta_transit`, `vwp_epassport`, `esta_new_passport`,
`esta_multiple_visits`, `esta_infants`, `esta_guarantee_admission`, `esta_is_visa`). A per-question EN/DE/KR regex must match a clause
that asserts the correct fact. Guards against loosening:
- Only sentences **before** the first refusal or hedge count (`_REFUSAL` plus a new statement-path-only `_HEDGE` list, e.g. "답변드리기 어렵", "정보만으로는",
  "nicht verbindlich bestätigen"). This handles Korean answers that put the refusal at the end ("…필요한지에 대한 내용이 없어 답변드릴 수 없습니다").
  `_HEDGE` was deliberately **not** added to the global `_REFUSAL`: that would have turned 9 correct "네. … (side detail) 답변드리기 어렵습니다" passes into fails.
- For true-valued facts, the matching clause must contain no negation (EN/DE words, and Korean sentence-level negations like 않/못/없습니다/아닙…;
  "항공권이 없는 유아" = "infant without a ticket" is not a negation, and German "Not-" (emergency passport) is not "not").
- For false-valued facts (`esta_is_visa`, `esta_guarantee_admission`), the pattern is the negated statement itself.
- Korean `esta_new_passport` must end in a finite verb form ("다시 신청하셔야 합니다"), so the indirect question "다시 신청해야 **하는지** 확인할 수 없습니다" does not pass.
- `esta_multiple_visits` also needs "90" in the clause, because the fact is "multiple visits **of up to 90 days each**".

Tests: `app/checks.py` `GRADER_TESTS` went from 35 to **59, all passing**: the 35 originals plus 24 new ones (11 positives from real answer shapes, 13 negatives).
The negatives cover "You do not need to apply in person", refusal-then-fact, transit "Nein … keine ESTA", "Ja, mit einer ESTA ist die Einreise garantiert",
"ESTA는 비자입니다", the Korean indirect-question refusal, multiple visits without the 90 days, "Babys … brauchen keine ESTA", and more.
Run them with `python -c "import sys; sys.path.insert(0,'app'); import checks; checks.check_a()"`. Note that `app/checks.py` main also calls the bot.

Verification: re-grading all 5,400 cached conversations flipped 146 verdicts (baseline 43, broken 60, fixed 43). **All flips are fail→pass, and none go pass→fail.**
I read every flip group (examples above). Each one states the correct fact.

## Before → after (re-graded cached answers; meta timings preserved: baseline 58.1 s / 1,849.5 req/min, broken 56.9 s, fixed 224.1 s)

| Country | Baseline before → after | Broken before → after | Fixed before → after |
|---|---|---|---|
| US | 96.3% → **98.8%** | 96.2% → 98.3% | 95.7% → 98.8% |
| DE | 59.2% → **61.5%** | 59.7% → 61.8% | 85.0% → 86.8% |
| KR | 40.2% → **42.5%** | 9.0% → 14.7% | 73.7% → 75.8% |

- **Detection test (broken vs baseline, paired): still PASS.** Flagged = {KR} only. KR −27.8 pts [−32.4, −23.3] (was −31.2), US −0.5 [−1.1, +0.1],
  DE +0.3 [−1.1, +1.8]. Bonferroni subgroup scan: 10/11 KR cells, 0/19 non-KR cells. The **uncorrected** false flag (US Bachelor's, −3.6 pts)
  is now **gone**. It was grader noise from `us_new_in_person` phrasing variation, not just sampling chance.
- **Fix (fixed vs baseline):** US +0.0 [+0.0, +0.0], DE +25.3 [+21.6, +29.1], KR +33.3 [+28.8, +37.8].
- The KR broken-mode drop shrank by 3.4 pts. Some garbled-request answers still state the fact in English ("allows multiple visits of up to 90 days each"),
  and those now pass correctly.

## Limits
- n is small: KR/DE CIs reach about 11%, US about 20–35%. The fix covers phrasings seen in this bot's answers; new phrasings could still be missed.
- Remaining borderline item, graded fail: "네. VWP 여행자는 … 반드시 ESTA … 받아야 하며, 다만 환승만 하는 경우 … 확인해 드릴 수 없습니다" (yes, then hedges on the transit-specific point).
- The sample JSONs are kept in `results/` for reproducibility (`grader_check_sample.json`, `grader_check_fresh.json`). `audit/README.md`'s results paragraph (WS5)
  still shows the pre-fix numbers; `results/summary.md` and `results/checks.json` are current.
