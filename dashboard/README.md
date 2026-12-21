# Dashboard (WS4) — "Who does your AI app fail?"

One static, offline page: `index.html` (plain JS/CSS, no CDN, works from `file://`).
It reads `window.AUDIT = {baseline, broken, fixed}` from `data.js` (real results) or falls back to
`mock_data.js` (clearly labelled **MOCK DATA** in a yellow banner).

## Files

| File | Purpose |
|---|---|
| `index.html` | The whole UI: header + realism AUCs, heatmap, mode/dimension/Δ controls, conversation list, side panel, footer. |
| `build_data.py` | Stdlib-only. `results/audit_{baseline,broken,fixed}.json` → `dashboard/data.js` (validates the contract, exits 1 with a clear message on bad/missing input). |
| `make_mock.py` | Stdlib-only, seeded (42). Generates `mock_data.js`: 600 personas per country, 1800 conversations per mode. |
| `selftest.py` | Temp-dir self-check for `build_data.py` (build, persona join, node parse, two error paths). |
| `mock_data.js` | Generated mock (kept on disk so the page opens with no build step). |
| `data.js` | **Not present until `build_data.py` runs** — loaded after `mock_data.js`, so real results silently replace the mock. |

## Usage

```bash
./.venv/Scripts/python dashboard/build_data.py            # results/ -> dashboard/data.js
./.venv/Scripts/python dashboard/build_data.py --results-dir X --personas-dir Y --out Z
./.venv/Scripts/python dashboard/make_mock.py             # regenerate mock_data.js
./.venv/Scripts/python dashboard/selftest.py              # self-check
```

Open `dashboard/index.html` in any browser. If `data.js` is absent the mock shows with the banner.

## Demo flow

1. Header: app, model, population n per country, realism-gate AUC per country with 95% CI, and the
   line "AUC near 0.5 = indistinguishable from real users".
2. Baseline heatmap: rows = country, columns = age band (switch to Education). Cell = pass rate
   (red → green), n underneath; hover tooltip has pass rate, 95% CI, n. Cells with n < 30 are hatched
   and say "too few".
3. Toggle **Broken** → KR row turns red. Toggle **Δ vs baseline** → cell shows change in percentage
   points; red/green only when the 95% CIs of the two modes do not overlap, grey "n.s." otherwise.
4. Click a cell → conversations for that group (request in original language with `dir="auto"`,
   bot answer, PASS/FAIL, missing facts). Click a conversation → side panel with full detail (Esc or × closes).
5. **Fixed** + Δ → KR is green and significant; US/DE stay grey (n.s.).

## Decisions (no one to ask)

- **Data loading.** Both `mock_data.js` and `data.js` are included via `<script>`; `data.js` comes
  second so it overrides the mock. Mock banner shows only when `window.AUDIT_MOCK === true`
  (mock sets true, `build_data.py` sets false). A missing `data.js` logs a harmless 404 on `file://`.
- **Group rows.** `groups[]` may be per (country × age_band × education) or marginals. The UI
  aggregates all rows matching (country, column value): a single row uses its own CI verbatim;
  multiple rows are pooled with a 95% Wilson interval. Rows whose value is `""`, `"All"` or `"*"`
  are ignored for that dimension.
- **Conversation demographics.** The results contract has no age/education on conversations, so
  `build_data.py` joins `age_band`/`education` from `personas/out/*.jsonl` by `(country, pid)` when
  those files exist (conversations that already carry the fields are kept as-is). Without the
  join, clicking a cell shows a clear notice instead of an empty list.
- **Significance** = the two 95% CIs do not overlap (`hi_A < lo_B` or `lo_A < hi_B`); no p-values.
- **Mock story** (per brief): baseline KR 60+ ≈ 10% pass (other groups ~86–94%), broken → all KR 0%
  (US/DE unchanged, paired same seed), fixed → everyone ~90% (KR 60+ 91%). Mock includes a rare
  "No degree" education level (~2%) so the n < 30 hatching is visible in the Education view.
- **No frameworks, no chart library** — plain DOM built with `textContent` (no `innerHTML` from data).
- `make_mock.py` is kept in the folder so the mock is reproducible, not hand-edited.
- Heatmap uses a red→green pass-rate scale as requested (0% red, 100% green) on dark cells with
  white text, plus the numeric value in every cell so color is never the only encoding.

## Checks run

- (a) Inline script extracted from `index.html` passes `node --check`; `mock_data.js` loads in node
  (`window.AUDIT` has baseline/broken/fixed, 58 groups each, 1800 conversations each, `AUDIT_MOCK=true`).
  Rendered in headless Chrome at 1920×1080 and via Chrome DevTools: baseline, broken + Δ, fixed +
  Education, cell click, conversation click → side panel, Esc close, real `data.js` override (banner hidden).
- (b) `selftest.py`: `build_data.py` on a synthetic results dir in a temp folder → valid `data.js`
  parsed by node, persona join applied, invalid `pass_rate` and missing file both exit 1.
- (c) Grep over all dashboard files: 0 hits for secrets, API keys, absolute local paths, or external URLs.
