# Data scripts

## Line tags (used by the app)

`tag_lines.py` researches which companies cross which of the nine lines in `src/data/lines.ts`, with Claude and web search. The app reads its output, `src/data/generated/line-tags.json`.

```bash
pip install anthropic
export RALLY_ANTHROPIC_KEY=...                   # read by the script and passed to the SDK; never written anywhere
python scripts/data/tag_lines.py --companies     # choose the companies -> line_tag_companies.json
python scripts/data/tag_lines.py --only LMT XOM  # try a few first
python scripts/data/tag_lines.py                 # research the rest (resumable; stops at --budget, default $25)
python scripts/data/tag_lines.py --export        # -> src/data/generated/line-tags.json and docs/tags-review.csv
```

- **Companies:** the tickers in `scripts/alpaca_seed.mjs`, then the largest holdings of SPY, VOO and VTI (TickerInside, the same holdings the app loads) until each fund is 90% covered or 150 companies are reached. The cap comes first; `line_tag_companies.json` records the coverage.
- **What keeps a tag honest:** a tag is kept only if its source link is a page the web search returned in that run and is not a bare home page. Anything else is dropped and recorded under `dropped` in `out/line_tags.raw.json` (not committed), next to the full findings for each company.
- **Review:** to remove a tag, add it to `line_tag_removed.json` with the reason and run `--export` again. Do not edit the generated JSON by hand.
- **Cost:** about $0.11 a company on `claude-haiku-5-5` (up to 10 searches at $10 per 1,000, plus tokens). The script's figure is an estimate from the API's usage numbers; the Claude Console has the exact bill.

# Legacy test-fixture data scripts

Production no longer reads these files. They remain only for deterministic domain/unit tests that exercise the old pure back-test, exposure and trade algorithms without requiring Alpaca credentials. The production module graph uses `src/data/alpaca.ts`.

| Script | Run? | Writes | What it does |
| --- | --- | --- | --- |
| `pull_prices.py` | Yes, run on 2026-11-16 | `securities.json`, `funds.json`, `prices.json` | Pulls names, Yahoo Finance sector and industry, market cap, last close and about five years of daily adjusted closes for every ticker in `universe.json`. Fund holdings are weighted by market cap. |
| `placeholder_tags.py` | Yes | `tags.json` | Placeholder values tags: industry-label rules plus a short hand-checked list. Stands in for the script below. |
| `backtest_reference.py` | Yes | `src/domain/__fixtures__/backtest_reference.json` | Placeholder for the team's verified back-test script: an independent pandas version of the method in `src/domain/backtest.ts`, run over 17 scenarios. `backtest.reference.test.ts` checks the TypeScript against it. |
| `tag_values.py` | **No** (superseded by `tag_lines.py` above, which tags the nine lines) | `out/tags.candidate.json`, then `tags.json` with `--promote` | The real tagging step: Claude searches the web for each company and proposes tags with a strength, a reason and a source link. Needs an Anthropic credential and a human review of every tag before `--promote`, which replaces the tags of the researched companies and leaves the rest of `tags.json` alone. |

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install yfinance pandas          # for pull_prices.py
python scripts/data/pull_prices.py
python scripts/data/placeholder_tags.py

python scripts/data/backtest_reference.py           # after any change to prices, funds, tags or the sample portfolios

pip install anthropic                # for tag_values.py, when the team is ready to run it
python scripts/data/tag_values.py --only XOM LMT    # try two companies first
```

After changing a legacy generated file, run `npm test`: `src/data/seeded.test.ts` checks the test fixture contract.

## What is real and what is a sample

- **Real:** tickers, company names, Yahoo Finance sector and industry labels, prices (window fixed in `universe.json`, 2021-11-01 to 2026-10-30).
- **Sample:** which companies each fund holds and at what weight. `funds.json` is a 60-company cut of the largest names, weighted by market cap, not the funds' actual holdings. SPY and VOO track the same index, so they share one list.
- **Placeholder:** values tags (see above), the two sample portfolios in `src/data/seed/portfolios.ts`, and the eight alerts in `src/data/seed/alerts.ts`.

## Choices worth knowing about

- GEO and CXW (private prisons) and CCJ, UEC, LEU (uranium) are not in the S&P 500. They are in the universe because the PRD needs a private-prisons category and three same-sector alternatives for every flagged company, and almost every S&P 500 energy company is an oil and gas company.
- A re-run is close to but not exactly the same as the committed files: market caps and names come from Yahoo's current profile, and Yahoo restates adjusted closes after each later dividend or split. The committed files are the seed; regenerate them on purpose, not as part of a build.
- Several drug makers have no animal-testing tag in the placeholder because no source page was checked for them. The tagging script is expected to fill that in.
