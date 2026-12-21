"""Download public-domain US federal pages into app/corpus/ (text + source URLs).

travel.state.gov blocks direct requests (HTTP 403); usa.gov (the official US
government portal, which mirrors the passport guidance) and cbp.gov serve the
same public-domain material directly, so those are used as sources.
Run: ./.venv/Scripts/python app/fetch_corpus.py
"""
import json
import re
import time
from pathlib import Path

import httpx
from bs4 import BeautifulSoup

OUT = Path(__file__).parent / "corpus"
H = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36"}

PAGES = {
    "usagov_passport": "https://www.usa.gov/passport",
    "usagov_apply_adult": "https://www.usa.gov/apply-adult-passport",
    "usagov_renew_adult": "https://www.usa.gov/renew-adult-passport",
    "usagov_child": "https://www.usa.gov/child-passport",
    "usagov_lost_stolen": "https://www.usa.gov/lost-stolen-passport",
    "cbp_esta_faq": "https://www.cbp.gov/travel/international-visitors/esta/frequently-asked-questions-about-visa-waiver-program-vwp-and-electronic-system-travel",
    "cbp_vwp": "https://www.cbp.gov/travel/international-visitors/visa-waiver-program",
    "cbp_esta": "https://www.cbp.gov/travel/international-visitors/esta",
    "dhs_vwp": "https://www.dhs.gov/visa-waiver-program",
}


def html_to_text(html: str) -> str:
    soup = BeautifulSoup(html, "html.parser")
    for t in soup(["script", "style", "noscript", "header", "footer", "nav"]):
        t.decompose()
    main = soup.find("main") or soup.find(id="main") or soup.find("article") or soup.body or soup
    text = main.get_text("\n")
    lines = [re.sub(r"\s+", " ", l).strip() for l in text.splitlines()]
    return "\n".join(l for l in lines if l)


def main():
    OUT.mkdir(exist_ok=True)
    sources = {}
    for name, url in PAGES.items():
        for attempt in range(3):
            try:
                r = httpx.get(url, headers=H, follow_redirects=True, timeout=60)
                r.raise_for_status()
                break
            except Exception as e:
                if attempt == 2:
                    print(f"FAIL {name}: {e!r}")
                    r = None
                time.sleep(2)
        if r is None:
            continue
        text = html_to_text(r.text)
        (OUT / f"{name}.txt").write_text(text, encoding="utf-8")
        sources[name] = {"url": url, "fetched_from": str(r.url), "chars": len(text)}
        print(f"{name:22s} {len(text):7d} chars  {url}")
    (OUT / "sources.json").write_text(json.dumps(sources, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
