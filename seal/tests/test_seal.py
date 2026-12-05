from stamped_seal.fetch import first_cycle
from stamped_seal.parse import kind_of, letter_comments
from stamped_seal.split import mask

LETTER = """Responding to Review Comments
700 5th Avenue, Suite 2000, PO Box 34019, Seattle, WA 98124-4019
3042612-LU_ADDRESSING_CYCLE #1_Markup Summary
Subject: Zoning - SMC 23.54 - Parking, Access, and Solid
Waste
Review Type: Zoning
Page Index: 1
Show the sight triangle per R302.1(1)
on the site plan.
Zoning (1)
 PARCEL #: junk
Subject: 2012 SBC
Review Type: Addressing
Add the addresses. (1)
LOPEZC2 (1)
"""


def test_letter_blocks():
    c = letter_comments(LETTER)
    assert c == [
        {"subject": "Zoning - SMC 23.54 - Parking, Access, and Solid Waste", "review_type": "Zoning",
         "text": "Show the sight triangle per R302.1(1) on the site plan."},
        {"subject": "2012 SBC", "review_type": "Addressing", "text": "Add the addresses."},
    ]


def test_first_cycle_stops_at_response_or_resubmittal():
    d = lambda i, t, date: {"id": i, "documentType": t, "documentDate": date}
    docs = [d(1, "Plan Set - Land Use", "2024-01-01"), d(2, "Correction Letter", "2024-02-01"),
            d(3, "Correction Letter", "2024-02-02"), d(4, "Plan Set - Land Use", "2024-03-01"),
            d(5, "Correction Letter", "2024-04-01")]
    plan, letters = first_cycle(docs)
    assert plan["id"] == 1 and [x["id"] for x in letters] == [2, 3]


def test_kind_and_mask():
    assert kind_of("subdivide one development site into four unit lots") == "unit lot subdivision"
    assert kind_of("Land Use Application to adjust the boundary between two parcels") == "lot boundary adjustment"
    assert kind_of("allow a 7-story apartment building") == "new building"
    assert mask("call 206-555-1212 or (206) 555 1212, a@b.com") == "call [phone] or [phone], [email]"
