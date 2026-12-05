"""City folders: cities/<city>/city.json, rules/*.yaml, build.py. Contract: CONTRACTS.md "Cities"."""
import json
import os
import re
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
CITIES = ROOT / "cities"
MIN_KIND_PERMITS = 15  # below this a kind's list is too thin; use _all


def train_dir(city):
    return Path(os.environ.get("STAMPED_TRAIN", "~/.stamped/train")).expanduser() / city


def load_city(city):
    return json.loads((CITIES / city / "city.json").read_text())


def kind_of(cfg, description):
    """Kind of application from the public description by fixed wording; first match wins."""
    d = (description or "").lower()
    for k in cfg["kinds"]:
        if k["match"] and re.search(k["match"], d):
            return k["name"]
    return cfg["kinds"][-1]["name"]


def slug(kind):
    return re.sub(r"[^a-z0-9]+", "-", kind.lower()).strip("-")


def load_rules(city, kind):
    """Rules for a kind, or _all when the kind has too few training permits."""
    rules = CITIES / city / "rules"
    p = rules / f"{slug(kind)}.yaml"
    r = yaml.safe_load(p.read_text()) if p.exists() else None
    if not r or r["permits"] < MIN_KIND_PERMITS:
        r = yaml.safe_load((rules / "_all.yaml").read_text())
    return r


def mask(s):
    s = re.sub(r"[A-Z][a-z]+ [A-Z][a-zA-Z'-]+ \(\d+\)\s*$", "", s)  # markup author tag ("Jane Doe (4)") at the end of a comment: a reviewer's name
    s = re.sub(r"[\w.+-]+@[\w-]+(\.[\w-]+)+", "[email hidden]", s)
    return re.sub(r"(?<!\d)(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?!\d)", "[phone hidden]", s)  # same pattern as gate S1; looser ones ate code citations like SMC 23.24.045
