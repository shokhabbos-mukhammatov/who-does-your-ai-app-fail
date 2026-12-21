# Who does your AI app fail?

**Test an AI assistant on census-grounded synthetic users before launch, and see exactly which people it fails, with confidence intervals.**

Teams test their assistants with their own prompts, which are usually English, fluent and on-topic. Real users are older or younger, less or more educated, write in other languages, make typos. This project audits an assistant against a crowd of **1,800 synthetic people from the US, Germany and South Korea**, sampled from NVIDIA's census-grounded Nemotron-Personas. Each person asks the app a question in their own language and voice. The real answers are graded against an answer key, and the results are reported **by population group**.

Built for the Fireworks Ultra-fast Buildathon (Indie track) with **Fireworks Nexus**.

## The headline result
The app under test is a **US Travel & Entry Assistant**: a small retrieval bot over public-domain US federal pages about passports, ESTA and the Visa Waiver Program. Its documents are English-only, like many real deployments.

| Users | n | Answered correctly (baseline) | 95% CI |
|---|---|---|---|
| English speakers (US) | 600 | **98.8%** | 97.6–99.4% |
| German speakers | 600 | **61.5%** | 57.5–65.3% |
| Korean speakers | 600 | **42.5%** | 38.6–46.5% |

**Fix tested:** translate the query before retrieval and answer in the user's language. The same people and the same requests (a paired comparison) give these results:
- **German speakers: 86.8%** (+25.3 pts, CI +21.6 to +29.1).
- **Korean speakers: 75.8%** (+33.3 pts, CI +28.8 to +37.8).
- **English speakers: unchanged.**

## Can you trust it? Three checks
1. **Detection test: PASS.** We planted a bug that strips non-Latin characters.
   - The audit flagged **Korea and only Korea**: −27.8 pts (CI −32.4 to −23.3).
   - Across 30 subgroups (country × age, country × education; Bonferroni-corrected), 10 of 11 Korean cells were flagged and 0 of 19 others.
2. **Grader audit.** We sampled 75 failed answers and checked each one with a bilingual LLM checker plus by eye.
   - The deterministic grader had one blind spot: answers that state the conclusion without a literal "yes" or "no". We fixed it, adding 24 new positive and negative tests (59 tests in total, all passing).
   - Re-grading changed 146 of 5,400 verdicts, all fail → pass. **The finding held.**
   - Details: [`audit/grader_check.md`](audit/grader_check.md).
3. **Realism gate, reported honestly.** Do our synthetic requests look like real users' requests? A classifier (character n-grams + logistic regression, cross-validated AUC) tries to tell them apart from **real WildChat-1M users** of the same country and language, on a held-out split. AUC 0.5 means indistinguishable; 1.0 means trivially detectable.

   | Comparison (held-out real users) | US | DE | KR |
   |---|---|---|---|
   | Audit requests vs real users, any topic | 1.00 | 1.00 | 1.00 |
   | Same topics (personas re-express real users' intents) | 0.94 | 0.96 | 0.98 |
   | Same topics + real writing examples + real lengths (few-shot style transfer) | **0.83** [0.79–0.87] | **0.85** [0.82–0.89] | **0.92** [0.88–0.95] |

   - No held-out text ever enters a prompt; this is asserted in code.
   - A copy check (character 5-gram Jaccard) found no synthetic text that copies a real one (0 above 0.5).

   **Conclusion:** our synthetic users are still detectable. LLM-written requests are more polished than real ones, which matches published work on "silicon samples". Treat the audit as a **screening signal**: it finds *where* to look, and real-user testing confirms how big the gap is. The gate exists so this limitation is measured rather than hidden. Details: [`realism/README.md`](realism/README.md).

## How it works
```
Nemotron-Personas (US/DE/KR, census-calibrated)
   │  random sample, 600 adults per country (self-weighting)
   ▼
Persona request generator ── each persona asks one question in its own language and voice
   │                          (ultra-fast DeepSeek V4.1 Flash on Fireworks; ~1,000 requests/min)
   ▼
App under test (RAG bot over US federal pages) ── baseline / planted bug / fix
   │
   ▼
Deterministic grader (language-independent fact keys) ──► pass rates by group, Wilson 95% CIs
   │
   ├── Realism gate vs real WildChat users (held-out split, AUC with CI)
   ▼
Dashboard: verdict, who we tested, realism ladder, heatmap, bug → fix, conversation reader
```
Throughput: 1,800 graded conversations per mode in about a minute (baseline: 58 s, about 1,850 requests/min) on Fireworks ultra-fast inference.

## Run it
Requirements: Python 3.11+, a Fireworks / Nexus API key.
```bash
python -m venv .venv && ./.venv/Scripts/python -m pip install pandas pyarrow numpy scikit-learn openai httpx huggingface_hub beautifulsoup4 python-dotenv
echo "FIREWORKS_API_KEY=..." > .env
echo "FIREWORKS_BASE_URL=https://api.fireworks.ai/inference/v1" >> .env

./.venv/Scripts/python realism/fetch.py && ./.venv/Scripts/python realism/prepare.py   # real WildChat users, held-in/held-out split
./.venv/Scripts/python personas/sample.py                                              # 600 personas per country
./.venv/Scripts/python personas/generate.py                                            # one request per persona
./.venv/Scripts/python app/fetch_corpus.py                                             # federal pages for the test app
./.venv/Scripts/python audit/run_audit.py && ./.venv/Scripts/python audit/realism_auc.py && ./.venv/Scripts/python audit/checks.py
./.venv/Scripts/python realism/v2.py && ./.venv/Scripts/python realism/v3.py           # realism ladder
./.venv/Scripts/python dashboard/v2/build_data.py                                      # then open dashboard/v2/index.html
```
Each folder has its own README with checks and numbers: [`personas/`](personas/README.md), [`app/`](app/README.md), [`realism/`](realism/README.md), [`audit/`](audit/README.md), [`common/`](common/README.md).

Models: `deepseek-v4p1-flash-1214-ultrafast` via the Fireworks OpenAI-compatible endpoint, for persona requests, the app, and the realism intents. Seed 42; the same requests are used in every mode.

## Countries: four in the demo, more available

The demo covers four countries: the **United States, Germany and South Korea** (the 1,800-person study) and **Japan** (available in "Ask your own question" runs). We chose them to span English, a European language and two Asian languages.

The pipeline is not tied to these four. Personas come from NVIDIA's census-grounded Nemotron-Personas datasets, which are published for more countries: **Belgium, Brazil, El Salvador, France, India, Malaysia, Singapore, the United Kingdom and Vietnam**. Adding one takes three steps:

1. Map its persona fields (education, sex, region).
2. Add a language check.
3. Add grader tests for its yes/no phrasing, as was done for Japan.

Until a country has those grader tests, treat its numbers as unvalidated.

## Limitations
- **Synthetic users are not real users.** The realism gate shows they are still detectable (AUC 0.83–0.92 at best). Use the audit to find where to look, not to quote final numbers.
- **WildChat users are ChatGPT users, not travel-bot users.** The realism comparison uses general requests, with small held-out samples (151–298 per country).
- **One question per persona, one app, one domain.** Subgroup cells can be small; cells with n < 30 are marked.
- **The grader is deterministic and fact-based.** It was audited on a sample, not on every answer.
- **The audit used the default generator,** not the few-shot (v3) style generator, which was validated only on the realism comparison.

## Credits and data

- Landing page visual style (paper palette, pixel display type, grid and grain texture, bordered panels) adapted from the Deja View landing page, https://github.com/vincivv/deja-view.
- **NVIDIA Nemotron-Personas** USA / Germany / Korea / Japan, CC BY 4.0. Japan is available in "Ask your own question" runs; the 1,800-person study covers US, Germany and Korea.
- **allenai/WildChat-1M**, ODC-BY.
- **US federal web pages** (usa.gov, cbp.gov, dhs.gov), public domain.
- **Design guidance:** [taste-skill](https://github.com/Leonxlnx/taste-skill) (MIT); Instrument Sans (OFL).
- **Inspiration:** Gender Shades (narrative order), US Census ACS conventions (± margins, "statistically different?").

## Runtime model fallback (disclosure)
The app's live audits call **Fireworks ultra-fast inference through Nexus** (`deepseek-v4p1-flash-1214-ultrafast`).
- **When the Nexus key hits its usage cap,** `common/llm.py` switches automatically to **Anthropic Claude** (`claude-haiku-5-5`, needs `ANTHROPIC_API_KEY`) for a 10-minute cool-down, then tries Fireworks again.
- **Why:** on build day the Nexus Pass session cap was reached a few hours before the deadline. The buildathon moderators confirmed on the Fireworks Discord that using a different model API at runtime is fine if noted in the README.
- **Traceability:** each run records the model that actually answered in `meta.model`.
- **What's unchanged:** the study numbers in this README (1,800 people × 3 modes) were produced on Fireworks ultra-fast, and the whole build was done through Nexus.

## How this was built (AI-assistance disclosure)
- **Builder:** Shokhabbos Mukhammatov, building solo during the build week.
- **Implementation:** done by Claude Code agents **routed through Fireworks Nexus (Nexus Auto)**, running in parallel: realism gate, test app, personas, audit, grader audit and the dashboard (3 front-end builders + 1 polish pass).
- **Planning:** planning, research, idea selection and orchestration ran in a Claude Code session started before Nexus was connected, so not through Nexus.
- **Prior work:** the methods draw on the builder's earlier work (contributor to NVIDIA SDG-PGMs; a Stanford Converge buildathon simulation project). No code was reused.

## Deploy

The app is a single stdlib HTTP server (`server.py`) serving the dashboard and a run API.

**Run locally**
```bash
./.venv/Scripts/python server.py --port 8800
# open http://127.0.0.1:8800/  ->  /dashboard/v2/run.html
```
`FIREWORKS_API_KEY` (and optionally `FIREWORKS_BASE_URL`) are read from the environment or `.env`. Without the key the dashboard and stored results still load; `POST /api/runs` returns `503 FIREWORKS_API_KEY not set`.

**Railway (Hobby)**
1. Push the repo to GitHub and create a Railway service from it (Nixpacks, Python 3.12 via `.python-version`; `railway.json` sets the start command `HOST=0.0.0.0 python server.py` and healthcheck `/api/defaults`).
2. Set service variables: `FIREWORKS_API_KEY` (required for new runs), optionally `FIREWORKS_BASE_URL`.
3. Generate a public domain. Railway injects `PORT`; `server.py` binds `HOST=0.0.0.0` from the start command, which turns on the public guardrails automatically (`PUBLIC=1` is implied when `HOST` is not `127.0.0.1`).

**Public guardrails** (env-configurable, safe defaults when public):
- `MAX_N` (default `100` public, `600` local) — max personas per country.
- `RUNS_PER_HOUR` (default `20`) — global cap; extra requests get `429`.
- 1 concurrent run — a second `POST /api/runs` while one is running gets `429`.
- `RUN_ACCESS_CODE` — if set, `POST /api/runs` requires header `X-Access-Code` (`403` otherwise); viewing results stays open. `/api/defaults` reports `access_code_required` and `max_n`.
- Endpoint targets: `http`/`https` only; the hostname is resolved and private/loopback/link-local/metadata addresses are rejected (SSRF guard); 30 s timeout, 1 MB response cap; the server's own `/demo-bot/chat` URL is handled in-process. System prompt max 4,000 chars; custom questions max 40.
- `PUBLIC=0` / `PUBLIC=1` can override the HOST-based default.

**Data and persistence:** everything needed to start (`personas/out/*.jsonl`, `app/corpus/`, `app/questions.json`, `results/audit_*.json`, `realism/realism_v{2,3}.json`, `dashboard/`) is committed. New runs are written to `results/runs/<run_id>/` (`audit_baseline.json`, `audit_fixed.json`, `data.js`, `status.json`). On Railway the filesystem is ephemeral: runs survive restarts only within the same deployment and are lost on redeploy. Do not commit `.env`.

**Checks:** `./.venv/Scripts/python audit/test_engine.py` (offline unit tests) and `./.venv/Scripts/python audit/test_engine.py --e2e` (starts the server, runs demo/endpoint/prompt audits, and tests the guardrails; needs the API key).
