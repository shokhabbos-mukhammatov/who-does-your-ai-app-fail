# WS1 Realism gate

**Source:** first user turn of `allenai/WildChat-1M` (ODC-BY), pulled through the HF datasets-server `/filter` API (`fetch.py`, about 12 min). US/English: 4,000 rows from 40 random pages out of 136,496. DE/German: all 14,340 rows. KR/Korean: all 2,137 rows. The data is cached in `realism/data/`, which is gitignored.

**Filter (`prepare.py`):** keeps a turn when it is 10–500 characters long, has at most 4 newlines, contains no code markers, and has no creative-writing, role-play, jailbreak, translate or rewrite keywords (EN/DE/KO). It must also contain a question cue: a `?` or a question or help word in EN/DE/KO. After that, exact and 25-character-prefix duplicates are removed and **one request per user** (`hashed_ip`) is kept. Without that cap, heavy users' personal style made real-vs-real AUC 0.65–0.70. The split is 50/50 **by user** (seed 0, sha256 of the IP). 10 kept examples per country are in `prepare.log`.

**Counts (held-in / held-out):** US 210 / 191 · DE 320 / 298 · KR 152 / 151. That leaves 10%, 4% and 14% of the raw rows; DE has many rows but only 639 distinct users after filtering.

**Gate (`gate.py`):** `auc(texts, country, split="heldout") -> {"auc","ci95","n_real","n_syn"}`. `country` is US, DE or KR (full names also accepted). Classes are balanced by subsampling the bigger side, so n is capped at the held-out size. It uses char_wb TF-IDF (2–5) and logistic regression, takes out-of-fold probabilities from 5-fold CV, and gives a Hanley-McNeil 95% CI. Use `split="heldin"` for tuning.

**Checks (`checks.py`, log in `checks.log`):** (a) real held-in vs held-out, n=all: US 0.54, DE 0.44, KR 0.48 (n=100: 0.49 / 0.39 / 0.56). (b) English texts labelled KR: 0.998, labelled DE: 0.994. Templated "I want to know about ESTA …" x300: 1.00 for all three countries. (d) one `auc()` call ≈0.7 s; all checks 5 s.

**Caveats:** an AUC slightly *below* 0.5 is the usual small-sample cross-validation artifact, not a signal. Because held-out n is small (151–298), CIs are about ±0.05–0.08. WildChat users are not the general population.

## v2: topic-matched gate (WS6)

**Problem.** The gate above scores the persona requests (100% about passports/ESTA) against general WildChat traffic, so it measures *topic*, not *voice*. `TOPIC_RE` matches 100% of the original audit requests vs 0–1% of real held-out turns (US 1%, DE 0%, KR 0%). That is why AUC is 1.000 for every country, and no style knob can move it.

**Method (`v2.py`, run `./.venv/Scripts/python realism/v2.py --n 300`, 307 s, model `deepseek-v4p1-flash-1214-ultrafast`).**
1. **Intents from held-in only.** For each country, every real held-in turn (US 210, DE 320, KR 152) is turned into one neutral English intent ("Asks …", "Wants …") by the LLM at temperature 0.3 (`INTENT_SYS`), with wording copying forbidden. Intents are cached in `v2_out/intents_{c}.json`.
2. **Persona re-expression.** 300 personas per country are sampled (seed 200; 300 of the 600 in `personas/out/{c}.jsonl`); each re-expresses one held-in intent (cycled, shuffled) in its own language and voice. The prompt builder, style jitter, language check and cleaner are imported from `personas/generate.py` (`build_messages`, `style_for`, `check_lang`, `clean`) and run with the same temperature 0.85, max_tokens 800 and 2 language-retry rounds. **One deliberate change:** the system message's addressee `online 'US Travel & Entry Assistant'` is replaced with `online AI assistant`. In a KR pilot the original addressee made the model bend non-travel intents toward travel (e.g. "US shopping-mall rent", "ESTA …") and re-inject the topic. Everything else in the prompt is verbatim. Texts that still fail the language check are dropped and counted (US 0, DE 2–14 depending on setting, KR 0).
3. **Matched-topic AUC.** These persona texts are scored against the real **held-out** split with `gate.auc()` (unchanged classifier: char_wb 2–5 TF-IDF + logistic regression, 5-fold OOF, Hanley–McNeil CI, classes balanced by subsampling). Intents come from held-in; the compared real turns are held-out, so no real text is on both sides. `gate.auc()` gained an optional `real_texts=` keyword (default behaviour unchanged) so the tuning step can pass a held-in half.
4. **Tuning on held-in only.** Held-in is shuffled (seed 0) and split in halves: intents from half A, comparison real = half B (n = 105 US / 160 DE / 76 KR). Four knob settings are scored; the one with held-in AUC closest to 0.5 is picked. Then held-out AUC is reported before (default knobs) and after (best knobs), with the same personas and intents (seed 200).
5. **Secondary diagnostic: masked audit.** The original audit requests (`personas/out/requests_{c}.jsonl`, n=600) and the held-out real turns are both passed through `mask_topic()` (fixed word list: passport(s), visa(s), esta, travel/trip/flight, usa/u.s./america/american, reisepass, visum, einreise, amerika, urlaub, reise, flug, 여권, 비자, 에스타, 미국, 여행, 입국 → ` [TOPIC] `; "us" the pronoun is not masked), then scored with the same gate.

**Results (`realism_v2.json`, every number from the run):**

| Country | Topic-confounded (orig audit) | Masked audit (secondary) | Matched-topic before (default) | Matched-topic after (best) | Best style | Held-in tuning AUC |
|---|---|---|---|---|---|---|
| US | 1.000 [1.000, 1.000], n=191 | 1.000 [1.000, 1.000], n=191 | 0.951 [0.929, 0.974], n=191 | 0.938 [0.913, 0.963], n=191 | `short_casual` (f 0.2, typo 0.4, len 0.1, mix 0.3) | 0.944 (n=105) |
| DE | 1.000 [1.000, 1.000], n=298 | 1.000 [1.000, 1.000], n=298 | 0.980 [0.968, 0.991], n=298 | 0.959 [0.942, 0.975], n=294 | `short_neutral` (f 0.4, typo 0.3, len 0.15, mix 0.3) | 0.961 (n=160) |
| KR | 1.000 [1.000, 1.000], n=151 | 1.000 [1.000, 1.000], n=151 | 0.992 [0.983, 1.000], n=151 | 0.976 [0.958, 0.994], n=151 | `short_neutral` | 0.961 (n=76) |

Held-in grid (AUC, n = half B): US default 0.965, short_neutral 0.945, short_casual 0.944, terse_sloppy 0.976. DE 0.979, 0.961, 0.974, 0.977. KR 0.979, 0.961, 0.976, 0.973. "Before" uses default knobs; "after" uses the per-country winner, and DE "after" has n=294 because 6 of 300 generations failed the language check and were dropped. Meta (model, seeds, counts, timing) is in `realism_v2_meta.json`; cached intents and generations are in `realism/v2_out/` (scratch, regenerable).

**What it shows.**
- Topic was the dominant signal: matching topic drops AUC from 1.000 to 0.94–0.99. Style tuning then improves held-out AUC by 0.013 (US), 0.021 (DE) and 0.017 (KR), and the tuning winner transfers (held-in and held-out rankings agree: the two short settings beat `default` and `terse_sloppy`).
- **The persona requests are still distinguishable at matched topics** (AUC 0.94–0.98, CIs exclude 0.5 by a wide margin). The residual is style, not topic: the median length of the default persona texts is 323 / 375 / 137 chars vs 102 / 69 / 29 for real held-out turns, and LLM-written requests are complete, polite sentences while real WildChat turns are terse and often sloppy. Even the `terse_sloppy` setting is an instruction to the model, not a property of the output (US held-in AUC rose to 0.976). This gate therefore does **not** certify voice realism; it is an honest upper bound on what the persona generator achieves.
- **Masked audit is 1.000 for all three countries.** Masking a dozen topic words is not enough: the original audit requests still differ from real turns in length, register and vocabulary, and the placeholder itself marks them. It is reported only as a secondary diagnostic and should not be quoted as a realism result.

**Limits.**
- WildChat users are ChatGPT users, not users of a US travel/entry bot. Intents are therefore general-purpose questions, not passport/ESTA questions; a matched-topic gate for the real app would need real travel-bot logs.
- Small n: held-out is 151–298 turns per country and the tuning halves are 76–160, so CIs are ±0.02–0.03 on the matched-topic AUCs and tuning differences of ~0.02 are within noise of the selection step (the winner was chosen on 76–160 items).
- Intents are LLM paraphrases of held-in turns, so some nuance is lost; for US the intents and synthetic texts are both English, so wording overlap cannot be fully ruled out despite the no-copy instruction.
- One persona = one message and one intent per message; real users send follow-ups and multi-part questions.
- Dropped language failures (DE up to 14/300 in `short_casual`) slightly change the synthetic distribution and n.

## v3: few-shot style transfer (WS6b)

**Idea.** v2 left AUC at 0.94–0.98 with a clear residual: persona texts are much longer than real turns (median 323/375/137 vs 102/69/29 chars) and read like polished LLM prose. v3 keeps v2's pipeline (same personas seed 200, same held-in intents from `v2_out/intents_{c}.json`, same language check/cleaner from `personas/generate.py`, same neutral addressee, same classifier in `gate.auc()`) and adds two things to each prompt:
1. **k real held-in requests of the same country** sampled per message as style examples, with the instruction "Write the way these real people write: same length, punctuation, casing, typos and directness. Write about YOUR question above, not about the examples" and a "STYLE ONLY - do NOT copy their content, topics or wording" label.
2. **A hard length target**: "about N characters", where N is sampled from the real held-in length distribution (per-message, with replacement).

Style knobs (formality/typo/code_mix) are fixed to v2's per-country winner (`US short_casual`, `DE/KR short_neutral`); only k and the length target are varied. Script `v3.py`, log `v3_run.log`, 450 s at n=300/country, concurrency 32, model `deepseek-v4p1-flash-1214-ultrafast`. Cache in `realism/v3_out/` (scratch).

**Protocol.** Tuning grid k ∈ {3,5,8} × length target on/off on the held-in half-split (seed 0): exemplars, intents and length-target pool all from half A; comparison real = half B (n = 105/160/76). Winner = held-in AUC closest to 0.5. Held-out: exemplars, intents and length-target pool from **all held-in only**; every final prompt is scanned and asserted to contain no held-out text (`heldout_prompt_leaks: 0`, also asserts exemplar pool ∩ held-out = ∅). Copy check: for every final synthetic text, max character 5-gram Jaccard (lowercased, whitespace-normalized) against every held-in real text; outputs > 0.6 against the exemplar pool are rejected before scoring.

**Results (`realism_v3.json`):**

| Country | v2 held-out AUC | v3 held-out AUC | Best setting | Held-in tuning AUC | Lang fails | Copy-rejected | Median max-5-gram Jaccard | Share > 0.5 | Median len syn / real held-out |
|---|---|---|---|---|---|---|---|---|---|
| US | 0.938 | **0.832** [0.791, 0.873], n=191 | k=8, length target | 0.865 (n=105) | 11 | 2 | 0.085 | 0.000 | 108 / 102 |
| DE | 0.959 | **0.853** [0.820, 0.885], n=273 | k=5, length target | 0.792 (n=160) | 27 | 0 | 0.105 | 0.000 | 89 / 70 |
| KR | 0.976 | **0.915** [0.882, 0.948], n=151 | k=3, length target | 0.917 (n=76) | 0 | 0 | 0.026 | 0.000 | 32 / 29 |

Held-in grid (AUC): US k3 0.957 / k3+len 0.893 / k5 0.965 / k5+len 0.907 / k8 0.968 / k8+len 0.865. DE 0.944 / 0.857 / 0.963 / 0.792 / 0.967 / 0.846. KR 0.984 / 0.917 / 0.986 / 0.950 / 0.975 / 0.923. Length target wins in every country and improves held-in AUC by 0.04–0.17; k matters less (k=8 best for US, k=5 for DE, k=3 for KR), and without the length target k=8 is the worst setting everywhere — examples alone do not shorten the output enough.

**What it shows.**
- Few-shot exemplars plus a sampled length target cut held-out AUC by 0.11 (US), 0.11 (DE) and 0.06 (KR), and bring median synthetic length to within ~10–20% of real (US 108 vs 102, KR 32 vs 29, DE 89 vs 70). The gate is no longer trivially separable, but **it still detects the persona texts**: AUC is 0.83–0.92 with CIs far from 0.5, so v3 still does not certify voice realism. KR is the weakest improvement (0.915): Korean real turns are extremely short and the model's Korean is still clean/grammatical compared to real chat.
- **No copying:** median max 5-gram Jaccard is 0.03–0.10, no synthetic text exceeds 0.5, and only 3 texts across 900 were rejected for >0.6 (US 2, DE 0, KR 0). The improvement is style transfer, not exemplar reuse.
- **Language-check failures** (US 11, DE 27, KR 0) are mostly outputs that were too short to pass the checker (US needs ≥4 words, DE needs German markers) when the sampled length target was very short; the retries lengthen them slightly, so the synthetic length distribution is mildly biased upward at the low end. Dropped texts also shrink n_syn (US 287, DE 273) and the classifier then subsamples real to match.

**Export for audit requests.** `realism.v3.style_prompt_messages(persona, intent_or_question_en, country, seed)` returns OpenAI-style messages using the country's tuned `best_setting` from `realism_v3.json` (fallback k=5 + length target), drawing its exemplars and length target only from held-in real turns with `random.Random("audit:{country}:{seed}")`. It takes `persona["persona_text"]`, `age`, `sex`, `education`, `region`, `occupation` and any English question intent (e.g. `intent_en` from `app/questions.json`); callers still apply `personas.generate.clean` and `check_lang` as in v2. Verified for all three countries (US 8 examples / target 84, DE 5 / 39, KR 3 / 19 at seed 42).

**Limits.** Same as v2: WildChat intents are general-purpose, not travel questions; small n; one message per persona. Length targets are sampled independently of the intent, so a very short target on a complex intent yields a terse but sometimes awkward request. The style knobs were inherited from v2 rather than re-tuned jointly with k. Held-in and held-out medians differ slightly (DE 77 vs 70), so the held-in-sampled length targets are a touch too long for DE.
