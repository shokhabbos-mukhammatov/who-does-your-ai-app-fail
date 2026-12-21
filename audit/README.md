# audit/ — integration + audit (WS5)

One command per step, all run with `./.venv/Scripts/python`:

| Step | Command | Output |
|---|---|---|
| Audit (3 modes, 1,800 requests each) | `audit/run_audit.py [--modes ...] [--limit N]` | `results/audit_{baseline,broken,fixed}.json`, answer cache `results/cache_{mode}.jsonl` |
| Realism AUC (held-out) | `audit/realism_auc.py` | `results/realism.json`, injected into `audit_*.json["realism"]` |
| Checks + summary | `audit/checks.py` | `results/checks.json`, `results/summary.md` (every number comes from the result files) |
| Style tuning | `audit/tune.py [US,DE,KR]` | `results/tuning.json`, `results/requests_tuned_{c}.jsonl`, intermediates in `results/tune/` |

Logs: `logs/ws5_audit.log`, `logs/ws5_tune.log`.

## Results (run 2026-12-20, model `deepseek-v4p1-flash-1214-ultrafast`)
- **Baseline pass rate:** US 96.3% [94.5, 97.6], DE 59.2% [55.2, 63.0], KR 40.2% [36.3, 44.1] (n=600 each, Wilson 95%).
- **Detection test (broken vs baseline, paired):** US −0.2 pts [−1.4, +1.1], DE +0.5 [−1.0, +2.0], KR −31.2 [−35.4, −27.0]. Only KR is flagged → **PASS**. In the Bonferroni-corrected subgroup scan (30 cells), 10/11 KR cells and 0/19 non-KR cells are flagged. Uncorrected, one US cell (Bachelor's, −3.6 pts, n=110) would be flagged. That is a chance-level false positive: answers flip even on requests the bug leaves unchanged (US 4, DE 15 flips), because the model isn't deterministic at temperature 0.
- **Fix (fixed vs baseline, paired):** US −0.7 [−2.0, +0.6] (no change), DE +25.8 [+21.9, +29.7], KR +33.5 [+28.9, +38.0].
- **Realism (held-out):** AUC 1.000 for US, DE and KR. **Tuning:** 4 settings × 3 countries on 80 requests each. Every held-in AUC is ≥0.999, and held-out AUC is unchanged after tuning.
- **Throughput:** baseline 1,791 calls in 58.1 s (1,850 req/min), broken 56.9 s (1,889 req/min), fixed 224.1 s (480 req/min: 2 LLM calls for non-English requests plus a long retry tail). 0 errors.

## Decisions
- Pairing: every mode gets the identical request list (seed 42 from `personas/generate.py`). The bot runs at temperature 0. Deltas are per-item paired differences with a normal 95% CI. A group counts as flagged when the whole CI lies below 0.
- Detection verdict = the flagged country set is exactly {KR}, and no non-KR subgroup is flagged after Bonferroni correction (z=3.14 for 30 cells). Both the uncorrected and corrected scans are reported in `checks.json`.
- The cache is keyed by `pid|question_id` and reused only if the request text matches. Failed calls are not cached, so a rerun retries them. A rerun from a full cache records `n_api_calls_this_run=0`, and the throughput row then reflects that rerun, so the numbers above come from the first run (also in `logs/ws5_audit.log`).
- The realism script is named `realism_auc.py`, not `realism.py`, so it does not shadow the `realism` package.
- Tuning picks the setting with held-in AUC closest to 0.5. All settings tied at about 1.0, so `default` was picked and `requests_tuned_*` are just a regeneration with the default knobs. The full audit was **not** rerun with tuned requests, since that would add nothing.

## Limitations / not done
- **The realism gate can't be satisfied by style alone.** The real pool is general WildChat traffic: only 9/401 US, 24/618 DE and 3/303 KR real turns mention passports, visas, travel or the USA (keyword count). Our requests are 100% on that topic, so a char n-gram classifier separates them on topic words. This held even when the synthetic median length matched or undercut the real one (US 104 vs 99 chars, KR 42 vs 30). To fix it, the gate needs a topic-matched real pool or topic-word masking. That belongs to WS1 and wasn't done here.
- Baseline DE/KR failures fit cross-lingual retrieval failure (English-only corpus, and the `fixed` translation step recovers +26/+34 pts). I did not hand-audit a sample of the grader's verdicts on DE/KR answers, so some failures may be grader strictness.
