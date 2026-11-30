#!/usr/bin/env python3
"""Tag companies against Rally's nine lines with Claude and web search.

Run by a programmer before the demo, never at runtime. For each company Claude searches the web
and decides, line by line, whether a public record puts the company on that line. A tag is kept
only when its source link is a page the search actually returned, so nothing is tagged from
memory and no link is invented.

Three steps:

    python scripts/data/tag_lines.py --companies   # choose the companies (writes line_tag_companies.json)
    python scripts/data/tag_lines.py               # research them (resumable; stops at the budget)
    python scripts/data/tag_lines.py --export      # write the app's JSON and docs/tags-review.csv

Other options: --only LMT XOM (a few tickers), --redo (research again), --model, --budget, --workers.

The key is read from RALLY_ANTHROPIC_KEY and passed to the SDK directly. It is never written
anywhere. Needs `pip install anthropic`.

Two requests per company:
  1. research  - web search on; free-text findings with the pages they came from
  2. extract   - no tools, structured output; turns the findings into tag rows

Files:
  scripts/data/line_tag_companies.json   the companies, with how they were chosen (committed)
  scripts/data/out/line_tags.raw.json    every company's findings, tags and cost (not committed)
  scripts/data/line_tag_removed.json     tags a reviewer removed or reworded, with why; --export applies it
  src/data/generated/line-tags.json      what the app reads
  docs/tags-review.csv                   every tag, for the team to spot-check
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import re
import sys
import threading
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
COMPANIES = HERE / "line_tag_companies.json"
RAW = HERE / "out" / "line_tags.raw.json"
REMOVED = HERE / "line_tag_removed.json"
APP_JSON = ROOT / "src" / "data" / "generated" / "line-tags.json"
REVIEW_CSV = ROOT / "docs" / "tags-review.csv"
ALPACA_SEED = ROOT / "scripts" / "alpaca_seed.mjs"

KEY_VARIABLE = "RALLY_ANTHROPIC_KEY"
DEFAULT_MODEL = "claude-haiku-5-5"
DEFAULT_BUDGET_USD = 25.0
MAX_SEARCHES = 10
MAX_CONTINUATIONS = 6
MAX_COMPANIES = 150
TARGET_COVERAGE = 0.90
FUNDS = ["SPY", "VOO", "VTI"]
HOLDINGS_URL = "https://tickerinside.com/api/v1"
SEARCH_USD = 10 / 1000  # per web search

# USD per million tokens: (input, output). Cache writes cost 1.25x input; cache reads as listed.
PRICES = {
    "claude-haiku-5-5": {"input": 0.10, "output": 0.50, "cache_read": 0.01},
    "claude-sonnet-5-5": {"input": 2.00, "output": 10.00, "cache_read": 0.10},
}
# Haiku 5.5 costs five times as much on a request whose prompt is over 100,000 tokens.
HAIKU_LONG_PROMPT_TOKENS = 100_000
HAIKU_LONG_PROMPT_MULTIPLIER = 5

# Share classes of one company: the second ticker takes the first one's tags.
SAME_COMPANY = {"GOOG": "GOOGL"}

# The nine lines, as in src/data/lines.ts. The text after the colon is what counts for a tag.
LINES = {
    "military": "Military & defense: makes weapons, weapon systems or military equipment, or holds contracts with a defense ministry or armed forces.",
    "environment": "Environment & climate: extracts, refines, transports or burns fossil fuels as a business; or has a pollution, emissions or environmental violation, fine or settlement on record.",
    "human_rights": "Human rights & conflict: ties to immigration detention or prisons, surveillance sold to police or governments, forced labor in its supply chain, or business in war zones or occupied territories.",
    "labor": "Labor practices: workplace safety violations, wage and hour cases, labor board (NLRB) complaints, or child labor findings.",
    "privacy": "Data privacy: privacy fines, orders or settlements, data breaches that led to a penalty or settlement, or misuse of personal data.",
    "political": "Political donations: runs a company PAC that gives to candidates, or reports spending on lobbying.",
    "diversity": "Diversity & inclusion: discrimination or harassment cases, agency findings (EEOC, state civil rights agencies, Labor Department) or settlements over hiring, pay or promotion.",
    "taxes": "Corporate taxes: tax avoidance cases, disputes with a tax authority over profit shifting, state aid tax rulings, or documented use of tax havens.",
    "animal": "Animal welfare: tests products or drugs on animals, runs or buys from factory farms, or has an animal welfare violation on record.",
}

RESEARCH_SYSTEM = f"""You research one publicly traded company for Rally, a tool that shows investors which of their holdings cross lines they care about. Each finding is shown to users next to its source link, so it must be accurate and checkable by opening that link.

The nine lines:
{chr(10).join(f"- {key}: {text}" for key, text in LINES.items())}

For the company you are given, search the web and decide, line by line, whether a public record puts the company on that line. You have a limited number of searches, so start with the lines most likely to apply to this company and its industry, and use specific queries (the company name plus the kind of record, for example "Lockheed Martin Department of Defense contract award" or "Amazon OSHA citation warehouse").

Rules:
- Never rely on what you remember. A finding counts only if a page returned by your searches in this conversation supports it.
- The source must be a page about this specific company: an SEC filing, a federal contract or enforcement record, a court or agency case or press release, a company report, or a news report. Not a portal or search home page, not a general topic page, not a page about a different company.
- Prefer primary sources (regulators, courts, agencies, SEC filings, the company's own reports), then established news outlets or record trackers (for example OpenSecrets for PACs and lobbying, Violation Tracker for penalties).
- Give the exact URL of the page as it appeared in the search results. Do not shorten, guess or rebuild a URL.
- If you find no such page for a line, the company is not on that line. Many companies cross only a few lines, and saying so is a correct answer. Do not stretch a line to fit.
- Use records from the last ten years, or activity that is still going on. Leave older records out.
- Leave out trivial records. A single penalty under $100,000 is not enough on its own to put a company on the environment, labor, privacy or diversity line.
- Military & defense means weapons, military equipment, or technology and services for armed forces. An ordinary supply contract bought through a military office (fuel, medicines, office goods) is at most strength 1, and strength 3 is only for companies whose core business is defense.
- A lawsuit that was only filed is weaker than a finding, penalty or settlement: say which it is, and give it strength 1 unless the allegations are large and from a government agency.

Strength:
- 3 (major): the activity is the company's core business, or the record is large and central (for example a top defense contractor, an oil producer, a penalty in the hundreds of millions of dollars or more, a standing government order).
- 2 (moderate): a significant business segment, or a substantial or repeated record (several cases, a penalty in the millions or tens of millions).
- 1 (minor): a small or indirect involvement, a single smaller case, or routine activity many large companies share (for example an ordinary company PAC, or required animal testing of drugs).

Write your findings as plain text. For each line the company is on, give: the line id, the strength, one sentence saying what the record shows, and the exact URL of the one page that best supports it. Then list the lines you checked and found nothing for."""

EXTRACT_SYSTEM = """You turn research notes about one company into tag rows. Include a row only for lines the notes say the company is on, with the source URL copied exactly, character for character, from the notes. If the notes are unsure about a line or give no URL for it, leave that line out. At most one row per line. The reason is one plain-English sentence under 140 characters that states what the record shows, with no hedging words, no jargon and no mention of the research process."""

TAG_SCHEMA = {
    "type": "object",
    "properties": {
        "tags": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "line": {"type": "string", "enum": list(LINES)},
                    "strength": {"type": "integer", "enum": [1, 2, 3]},
                    "reason": {"type": "string"},
                    "sourceUrl": {"type": "string"},
                },
                "required": ["line", "strength", "reason", "sourceUrl"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["tags"],
    "additionalProperties": False,
}


# ---------------------------------------------------------------- companies

# Companies the TickerInside index lists without a name.
NAME_FIXES = {"ORCL": "Oracle Corporation", "SNDK": "Sandisk Corporation", "ACN": "Accenture plc", "IBM": "International Business Machines Corporation"}


def fetch_json(url: str) -> dict:
    request = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "holdings-fetch/1.0"})
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


def seed_tickers() -> list[str]:
    """The tickers in scripts/alpaca_seed.mjs (the PLAN object)."""
    plan = re.search(r"const PLAN = \{(.*?)\n\}", ALPACA_SEED.read_text(), re.S)
    if not plan:
        raise SystemExit(f"Could not find PLAN in {ALPACA_SEED}")
    body = "\n".join(line.split("//")[0] for line in plan.group(1).splitlines())
    return re.findall(r"\b([A-Z][A-Z.]*):\s*\d", body)


def choose_companies() -> int:
    """The Alpaca seed tickers, then the largest fund holdings until each fund is 90% covered or the cap is reached."""
    funds = {}
    for fund in FUNDS:
        payload = fetch_json(f"{HOLDINGS_URL}/fund/{fund.lower()}.json")
        # Same reading as server/alpaca-market-data.js: a ticker -> percent map.
        funds[fund] = {
            "asOf": payload.get("holdings_as_of"),
            "weights": {str(t).upper(): float(p) / 100 for t, p in payload["holdings"].items() if re.fullmatch(r"[A-Z0-9.-]{1,15}", str(t).upper())},
        }
    index = fetch_json(f"{HOLDINGS_URL}/ownership-index.json")
    names = {str(row[0]).upper(): row[1] for row in index["stocks"]} | NAME_FIXES
    sectors = {str(row[0]).upper(): row[2] for row in index["stocks"]}

    seed = seed_tickers()
    chosen = list(dict.fromkeys(seed))
    average = {}
    for fund in funds.values():
        for ticker, weight in fund["weights"].items():
            average[ticker] = average.get(ticker, 0) + weight / len(funds)
    covered = lambda fund: sum(fund["weights"].get(t, 0) for t in chosen)
    for ticker, _ in sorted(average.items(), key=lambda item: -item[1]):
        if len(chosen) >= MAX_COMPANIES or all(covered(f) >= TARGET_COVERAGE for f in funds.values()):
            break
        if ticker not in chosen:
            chosen.append(ticker)

    out = {
        "meta": {
            "chosenOn": date.today().isoformat(),
            "rule": f"The tickers in scripts/alpaca_seed.mjs, then the largest holdings of {', '.join(FUNDS)} by average weight, until each fund is {TARGET_COVERAGE:.0%} covered or {MAX_COMPANIES} companies are reached.",
            "holdingsSource": "TickerInside (CC BY 4.0), https://tickerinside.com",
            "holdingsAsOf": {name: fund["asOf"] for name, fund in funds.items()},
            "coverage": {name: round(covered(fund), 4) for name, fund in funds.items()},
        },
        "companies": [
            {"ticker": t, "name": names.get(t) or t, "sector": sectors.get(t), "fromSeed": t in seed, "averageWeight": round(average.get(t, 0), 6)}
            for t in chosen
        ],
    }
    COMPANIES.write_text(json.dumps(out, indent=1) + "\n")
    print(f"Wrote {len(chosen)} companies to {COMPANIES}. Coverage: {out['meta']['coverage']}")
    return 0


# ---------------------------------------------------------------- research


def url_key(url: str) -> str:
    """A URL reduced to host and path, so http/https, "www.", a trailing slash, a query string or a fragment do not make two links differ."""
    parts = urlsplit(url.strip())
    host = parts.netloc.lower().removeprefix("www.")
    return f"{host}{parts.path.rstrip('/')}"


def is_specific_page(url: str) -> bool:
    """False for a bare home page: a source has to be a page, not a portal."""
    parts = urlsplit(url.strip())
    return parts.scheme in ("http", "https") and bool(parts.netloc) and (len(parts.path.strip("/")) > 0 or bool(parts.query))


def request_cost(model: str, usage, steps: int = 1) -> tuple[float, int]:
    """Dollars for one response (an estimate, see below), and the number of web searches in it."""
    price = PRICES[model]
    fresh = usage.input_tokens or 0
    written = getattr(usage, "cache_creation_input_tokens", 0) or 0
    read = getattr(usage, "cache_read_input_tokens", 0) or 0
    searches = getattr(getattr(usage, "server_tool_use", None), "web_search_requests", 0) or 0
    tokens = (fresh * price["input"] + written * price["input"] * 1.25 + read * price["cache_read"] + (usage.output_tokens or 0) * price["output"]) / 1_000_000
    if model == "claude-haiku-5-5":
        # Haiku's long-prompt rate applies per model step, but a search turn reports the input
        # tokens of all its steps added together (each step re-reads the results so far). Assume
        # the prompt grows evenly from step to step, so the last and largest prompt is about
        # 2 / (steps + 1) of the total, and charge that step at the long rate if it passes the
        # threshold. This is an estimate; the Claude Console has the exact bill.
        prompt_total = fresh + written + read
        largest = prompt_total * 2 / (steps + 1) if steps > 1 else prompt_total
        if largest > HAIKU_LONG_PROMPT_TOKENS:
            tokens += largest * price["input"] * (HAIKU_LONG_PROMPT_MULTIPLIER - 1) / 1_000_000
    return tokens + searches * SEARCH_USD, searches


def research(client, model: str, company: dict) -> tuple[str, dict[str, str], float, int, int]:
    """Search the web about one company. Returns the findings, every page the search returned (key -> title), dollars and searches."""
    sector = f' TickerInside lists it under sector "{company["sector"]}".' if company.get("sector") else ""
    messages = [{"role": "user", "content": f"Company: {company['name']} (ticker {company['ticker']}).{sector}"}]
    seen: dict[str, str] = {}
    findings: list[str] = []
    cost, searches, tokens_in = 0.0, 0, 0
    for _ in range(MAX_CONTINUATIONS):
        response = client.messages.create(
            model=model,
            max_tokens=8000,
            system=RESEARCH_SYSTEM,
            tools=[{"type": "web_search_20250305", "name": "web_search", "max_uses": MAX_SEARCHES}],
            messages=messages,
        )
        # One model step per run of consecutive searches, plus the step that writes the answer.
        kinds = [block.type for block in response.content]
        steps = 1 + sum(1 for i, kind in enumerate(kinds) if kind == "server_tool_use" and (i == 0 or kinds[i - 1] != "server_tool_use"))
        spent, searched = request_cost(model, response.usage, steps)
        cost, searches = cost + spent, searches + searched
        tokens_in += response.usage.input_tokens or 0
        for block in response.content:
            # A successful search result is a list of pages; an error is a single object.
            if block.type == "web_search_tool_result" and isinstance(block.content, list):
                for result in block.content:
                    seen.setdefault(url_key(result.url), result.title or "")
            elif block.type == "text":
                findings.append(block.text)
        if response.stop_reason == "pause_turn":
            messages.append({"role": "assistant", "content": response.content})
            continue
        if response.stop_reason == "refusal":
            raise RuntimeError("request declined")
        if response.stop_reason == "max_tokens":
            raise RuntimeError("research ran out of output tokens")
        return "".join(findings).strip(), seen, cost, searches, tokens_in
    raise RuntimeError(f"research did not finish after {MAX_CONTINUATIONS} continuations")


def extract(client, model: str, company: dict, findings: str) -> tuple[list[dict], float]:
    """Turn findings into tag rows with a guaranteed shape."""
    response = client.messages.create(
        model=model,
        max_tokens=4000,
        system=EXTRACT_SYSTEM,
        output_config={"format": {"type": "json_schema", "schema": TAG_SCHEMA}},
        messages=[{"role": "user", "content": f"Research notes for {company['name']} ({company['ticker']}):\n\n{findings}"}],
    )
    cost, _ = request_cost(model, response.usage)
    if response.stop_reason != "end_turn":
        raise RuntimeError(f"extraction stopped with {response.stop_reason}")
    try:
        text = next(block.text for block in response.content if block.type == "text")
        return json.loads(text)["tags"], cost
    except (StopIteration, json.JSONDecodeError, KeyError) as error:
        raise RuntimeError(f"extraction returned no usable JSON ({type(error).__name__})") from error


def tag_company(client, model: str, company: dict) -> dict:
    findings, seen, cost, searches, tokens_in = research(client, model, company)
    rows, extract_cost = extract(client, model, company, findings) if findings else ([], 0.0)
    tags, dropped, lines_seen = [], [], set()
    for row in rows:
        url = row["sourceUrl"].strip()
        problem = None
        if row["line"] in lines_seen:
            problem = "second tag on the same line"
        elif not is_specific_page(url):
            problem = "source is a home page, not a page about the company"
        elif url_key(url) not in seen:
            problem = "source link was not among the pages the search returned"
        if problem:
            dropped.append({**row, "dropped": problem})
            continue
        lines_seen.add(row["line"])
        tags.append({"line": row["line"], "strength": row["strength"], "reason": row["reason"].strip(), "sourceUrl": url, "sourceTitle": seen[url_key(url)]})
    return {
        "ticker": company["ticker"],
        "name": company["name"],
        "model": model,
        "tags": tags,
        "dropped": dropped,
        "searches": searches,
        "inputTokens": tokens_in,
        "costUsd": round(cost + extract_cost, 5),
        "findings": findings,
    }


def load_raw() -> dict:
    return json.loads(RAW.read_text()) if RAW.exists() else {}


def run(args) -> int:
    import anthropic

    key = os.environ.get(KEY_VARIABLE)
    if not key:
        print(f"Set {KEY_VARIABLE} first.", file=sys.stderr)
        return 1
    if args.model not in PRICES:
        print(f"No price is listed for {args.model}; add it to PRICES so the budget can be tracked.", file=sys.stderr)
        return 1
    if not COMPANIES.exists():
        print("Run with --companies first.", file=sys.stderr)
        return 1
    companies = json.loads(COMPANIES.read_text())["companies"]
    if args.only:
        wanted = {t.upper() for t in args.only}
        companies = [c for c in companies if c["ticker"] in wanted]

    client = anthropic.Anthropic(api_key=key, max_retries=4)
    raw = load_raw()
    RAW.parent.mkdir(parents=True, exist_ok=True)
    # A second share class is not researched again; --export copies the first one's tags.
    companies = [c for c in companies if c["ticker"] not in SAME_COMPANY]
    todo = [c for c in companies if args.redo or c["ticker"] not in raw]
    lock = threading.Lock()
    state = {"spent": sum(entry.get("costUsd", 0) for entry in raw.values()), "stopped": False, "failed": 0}
    print(f"{len(todo)} companies to research with {args.model}. Spent so far: ${state['spent']:.2f} of ${args.budget:.2f}.")

    def work(company: dict):
        with lock:
            if state["stopped"] or state["spent"] >= args.budget:
                state["stopped"] = True
                return None
        return tag_company(client, args.model, company)

    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        futures = {pool.submit(work, company): company for company in todo}
        for done, future in enumerate(as_completed(futures), start=1):
            ticker = futures[future]["ticker"]
            try:
                entry = future.result()
            except Exception as error:  # one company failing must not stop the run
                with lock:
                    state["failed"] += 1
                print(f"[{done}/{len(todo)}] {ticker}: failed, will retry on the next run ({type(error).__name__}: {str(error)[:160]})", file=sys.stderr)
                continue
            if entry is None:
                continue
            with lock:
                raw[ticker] = entry
                state["spent"] += entry["costUsd"]
                # Save after every company so a stopped run loses nothing.
                RAW.write_text(json.dumps(raw, indent=1) + "\n")
                found = ", ".join(f"{t['line']}:{t['strength']}" for t in entry["tags"]) or "no lines"
                extra = f" ({len(entry['dropped'])} dropped)" if entry["dropped"] else ""
                print(f"[{done}/{len(todo)}] {ticker}: {found}{extra}  ${entry['costUsd']:.3f}, total ${state['spent']:.2f}", flush=True)
    if state["stopped"]:
        print(f"Stopped at the budget: ${state['spent']:.2f} of ${args.budget:.2f}. Finished companies are kept.")
    print(f"Done. {len(raw)} companies researched, {state['failed']} failed, ${state['spent']:.2f} spent. Next: --export")
    return 1 if state["failed"] else 0


# ---------------------------------------------------------------- export

def export() -> int:
    raw = load_raw()
    if not raw:
        print(f"Nothing to export: {RAW} does not exist yet.", file=sys.stderr)
        return 1
    companies = json.loads(COMPANIES.read_text())
    names = {c["ticker"]: c["name"] for c in companies["companies"]}
    review = json.loads(REMOVED.read_text()) if REMOVED.exists() else {}
    removed = review.get("removed", [])
    # A reviewer's shorter reason, where the source supports only part of what was written.
    corrected = {(c["ticker"], c["line"]): c["reason"] for c in review.get("corrected", [])}
    removed_keys = {(r["ticker"], r["line"]) for r in removed}

    tags = []
    for ticker in sorted(set(raw) | {alias for alias, source in SAME_COMPANY.items() if source in raw}):
        entry = raw.get(ticker) if ticker not in SAME_COMPANY or ticker in raw and raw[ticker]["tags"] else raw.get(SAME_COMPANY.get(ticker, ticker))
        for tag in entry["tags"]:
            if (entry["ticker"], tag["line"]) in removed_keys or (ticker, tag["line"]) in removed_keys:
                continue
            reason = corrected.get((entry["ticker"], tag["line"]), tag["reason"])
            tags.append({"ticker": ticker, "category": tag["line"], "strength": tag["strength"], "reason": reason, "sourceUrl": tag["sourceUrl"], "sourceTitle": tag["sourceTitle"]})
    order = list(LINES)
    tags.sort(key=lambda t: (t["ticker"], order.index(t["category"])))
    researched = sorted({t for t in raw} | {alias for alias, source in SAME_COMPANY.items() if source in raw})
    models = sorted({entry["model"] for entry in raw.values()})

    APP_JSON.parent.mkdir(parents=True, exist_ok=True)
    APP_JSON.write_text(
        json.dumps(
            {
                "meta": {
                    "status": "AI-researched with sources; still being reviewed by the team.",
                    "generatedBy": "scripts/data/tag_lines.py",
                    "generatedOn": date.today().isoformat(),
                    "models": models,
                    "companiesResearched": len(researched),
                    "removedInReview": len(removed),
                    "correctedInReview": len(corrected),
                },
                "researched": researched,
                "tags": tags,
            },
            indent=1,
            ensure_ascii=False,
        )
        + "\n"
    )
    REVIEW_CSV.parent.mkdir(parents=True, exist_ok=True)
    with REVIEW_CSV.open("w", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["ticker", "company", "line", "strength", "reason", "source URL"])
        for tag in tags:
            writer.writerow([tag["ticker"], names.get(tag["ticker"], tag["ticker"]), tag["category"], tag["strength"], tag["reason"], tag["sourceUrl"]])
    print(f"Wrote {len(tags)} tags on {len({t['ticker'] for t in tags})} of {len(researched)} researched companies to {APP_JSON} and {REVIEW_CSV}. {len(removed)} removed in review.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--companies", action="store_true", help="choose the companies and write line_tag_companies.json")
    parser.add_argument("--export", action="store_true", help="write the app's JSON and the review CSV from the raw results")
    parser.add_argument("--only", nargs="+", metavar="TICKER", help="research only these tickers")
    parser.add_argument("--redo", action="store_true", help="research again even if a company is already done")
    parser.add_argument("--model", default=DEFAULT_MODEL, help=f"default {DEFAULT_MODEL}")
    parser.add_argument("--budget", type=float, default=DEFAULT_BUDGET_USD, help=f"stop starting new companies at this many dollars (default {DEFAULT_BUDGET_USD:.0f})")
    parser.add_argument("--workers", type=int, default=4, help="companies researched at the same time (default 4)")
    args = parser.parse_args()
    if args.companies:
        return choose_companies()
    if args.export:
        return export()
    return run(args)


if __name__ == "__main__":
    raise SystemExit(main())
