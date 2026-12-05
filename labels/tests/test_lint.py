from stamped_labels import lint

RULES = {r["id"]: r for r in lint.load("seattle")}


def status(rid, text, permit=None, kind=None):
    return lint.check(RULES[rid], text, permit, kind or lint.kind_of(permit))["status"]


def test_text_present_fail_then_pass():
    before = "SHORT PLAT\nPARCEL A\nPARCEL B\nADDRESS SIGN MAINTENANCE AGREEMENT"
    after = before + "\nTOGETHER WITH AN EASEMENT FOR PEDESTRIAN ACCESS AND ADDRESS SIGN"
    k = "short subdivision"
    assert status("sea.addressing.address-sign-easement", before, kind=k) == "fail"  # an agreement is not the easement
    assert status("sea.addressing.address-sign-easement", after, kind=k) == "pass"


def test_not_applicable_outside_scope():
    assert status("sea.zoning.green-factor", "SHORT PLAT PARCEL B") == "n/a"
    assert status("sea.drainage.typical-drainage-condition-1", "SHORT PLAT\nUNIT LOT SUBDIVISION", kind="short subdivision") == "n/a"


def test_kind_scope():
    text = "ROWHOUSE\nGREEN FACTOR"
    assert status("sea.zoning.green-factor", "ROWHOUSE", kind="lot boundary adjustment") == "n/a"
    assert status("sea.zoning.green-factor", "ROWHOUSE", kind="new building") == "fail"
    assert status("sea.zoning.green-factor", text, kind="new building") == "pass"
    assert lint.kind_of("1234567-LU", "Land use application to adjust the boundary between two parcels") == "lot boundary adjustment"
    assert lint.kind_of("1234567-CN") == "building permit"


def test_permit_type_scope():
    text = "GARAGE\nFLOOR PLAN"
    assert status("sea.building.garage-fire-separation", text, "3041357-LU") == "n/a"
    assert status("sea.building.garage-fire-separation", text, "7004518-CN") == "fail"


def test_manual_rules_never_pass():
    assert status("sea.zoning.pedestrian-access-easement-width", "ACCESS EASEMENT 5 FT WIDE", kind="short subdivision") == "needs_review"


def test_every_rule_has_sources_and_a_known_check():
    for r in RULES.values():
        assert r["sources"], r["id"]
        assert r["check"]["kind"] in ("text_present", "manual"), r["id"]
        assert r["id"].startswith("sea.")


def test_built_rules_carry_links():
    import json
    built = json.loads((lint.LINT / "seattle" / "rules.json").read_text())
    assert len(built) == len(RULES)
    for r in built:
        for s in r["sources"]:
            assert s["url"].startswith("https://web.seattle.gov/dpd/edms/GetDocument?id=")
            assert s["permit"] and s["cycle"] and s["quote"]


def test_export_for_app():
    import re
    e = lint.export("seattle")
    assert len(e["rules"]) == len(RULES)
    for r in e["rules"]:
        assert (r["check"] is None) != (r["by_eye"] is None), r["id"]
        if r["check"]:
            re.compile(r["check"]["find"], re.I)  # JS and Python agree on this subset
            assert "\\n" not in r["check"]["find"]
    sign = next(r for r in e["rules"] if r["id"] == "sea.addressing.address-sign-easement")["check"]["find"]
    assert re.search(sign, "AN EASEMENT FOR PEDESTRIAN ACCESS AND ADDRESS SIGN", re.I)
