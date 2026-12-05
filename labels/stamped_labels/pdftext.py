"""pdftotext wrapper. Cached text never contains reviewer names: Author values are blanked on write."""
import re
import subprocess
from pathlib import Path

from .fetch import CACHE

VARIANTS = ("layout", "raw")
# Author value ends at a column gap (layout: comment text follows on the same line) or end of line.
_AUTHOR = re.compile(r"(Author:[ \t]?)(.*?)(?=[ \t]{3,}|$)", re.M)


def scrub_authors(text: str) -> str:
    """Replace each Author value with spaces of the same length, so layout columns stay aligned."""
    return _AUTHOR.sub(lambda m: m[1] + " " * len(m[2]), text)


def extract(pdf_path: Path, variant: str) -> str:
    if variant not in VARIANTS:
        raise ValueError(variant)
    out = CACHE / "text" / f"{pdf_path.stem}.{variant}.txt"
    if out.exists():
        return out.read_text()
    r = subprocess.run(["pdftotext", f"-{variant}", "-enc", "UTF-8", str(pdf_path), "-"],
                       capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(f"pdftotext {pdf_path.name}: {r.stderr.strip()}")
    text = scrub_authors(r.stdout)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(text)
    return text
