"""Redact person names, phones, emails and street addresses -> [NAME] [PHONE] [EMAIL] [ADDRESS].

Names are hard without NER, so they are collected per letter from evidence: the local part of every
email in the letter ("jane.q.doe@..." -> "Jane Q Doe"), the capitalised words just before an email,
and phrases like "contact Jane Doe". Those names are then redacted anywhere in the letter's comments.
Permit numbers (1234567-LU) and code sections (SMC 23.54.030) are left alone.
"""
import re

EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
PHONE = re.compile(r"(?<![\w.])(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]{0,2}\d{3}[\s.-]\d{4}(?!\d)")
CAP = r"[A-Z][a-zA-Z'’-]+"
NAME = rf"{CAP}(?: [A-Z]\.?)?(?: {CAP}){{1,2}}"
BEFORE_EMAIL = re.compile(rf"({NAME})\s*[(\[<]?\s*$")
INTRO = re.compile(rf"\b(?:contact|reach out to|speak with|call|email|e-mail|questions to|reviewer|planner|arborist)\s*:?\s+(?:Mr\.?|Ms\.?|Mrs\.?|Dr\.?)?\s*({NAME})")
SUFFIX = r"(?:St|Street|Ave|Avenue|Way|Pl|Place|Rd|Road|Dr|Drive|Blvd|Boulevard|Ct|Court|Ln|Lane|Ter|Terrace|Pkwy|Parkway|Hwy|Highway|Cir|Circle)"
ADDRESS = re.compile(rf"\b\d{{2,6}}\s+(?:(?:N|S|E|W|NE|NW|SE|SW)\s+)?(?:\d+(?:st|nd|rd|th)|{CAP})(?:\s+{CAP}){{0,2}}\s+{SUFFIX}\b\.?(?:\s+(?:N|S|E|W|NE|NW|SE|SW)\b)?")
TRAILING = re.compile(r"(?:\s*(?:\[NAME\]|\[EMAIL\]|\[PHONE\])[\s,;|/()-]*)+$")
NOT_NAMES = {"Land Use", "City Light", "Seattle City", "Review Type", "Page Index"}


def names_in(text: str) -> set[str]:
    """Person names evidenced in one letter's text."""
    names = set()
    for m in EMAIL.finditer(text):
        local = re.sub(r"[-_]?c$|\d+$", "", m[0].split("@")[0])  # "sam.sample-c" (contractor tag), "jdoe2"
        parts = [p for p in re.split(r"[._]", local) if len(p) > 1]
        if len(parts) >= 2:
            names.add(" ".join(p.capitalize() for p in parts))
            names.add(f"{parts[0].capitalize()} {parts[-1].capitalize()}")
        line_start = text.rfind("\n", 0, m.start()) + 1
        b = BEFORE_EMAIL.search(text[line_start:m.start()])
        if b:
            names.add(b[1].strip())
    names |= {m[1].strip() for m in INTRO.finditer(text)}
    return {n for n in names if n not in NOT_NAMES and len(n) > 4}


def redact(text: str, names=()) -> str:
    if not text:
        return text
    text = EMAIL.sub("[EMAIL]", text)
    text = PHONE.sub("[PHONE]", text)
    for n in sorted(names, key=len, reverse=True):
        text = re.sub(r"\b" + r"[\s.]+".join(map(re.escape, n.split())) + r"\b", "[NAME]", text, flags=re.I)
    text = INTRO.sub(lambda m: m[0].replace(m[1], "[NAME]"), text)
    text = ADDRESS.sub("[ADDRESS]", text)
    return text


def redact_comment(text: str, names=()) -> str:
    """Redact, then drop a contact signature ([NAME] [EMAIL] [PHONE]) glued to the end of a comment."""
    return TRAILING.sub("", redact(text, names)).strip()
