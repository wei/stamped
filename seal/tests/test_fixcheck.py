from stamped_seal.fixcheck import cases, grams, is_header, mask, names_discipline, norm_discipline, quotes_letter, repeated


def test_discipline_names_match_across_datasets():
    assert norm_discipline("Ordinance Structural") == norm_discipline("Ordinance/Structural") == "ordinance structural"
    assert norm_discipline("MHA") == norm_discipline("Mandatory Housing Affordability")
    assert norm_discipline("ECA GeoTech") != norm_discipline("Geo Soils")


def test_header_dropped_from_items():
    header = "This project has been reviewed for conformance with one or more of the following codes: 2021 SBC.Tree (1)"
    assert is_header(header) and not is_header("Missing or outdated code edition on sheet A1.")
    c = lambda cyc, text, t="Tree": {"permitnum": "1-CN", "reviewtype": t, "reviewcycle": str(cyc), "comment": text,
                                     "documenttitle": "", "documentdate": "2024-10-03T00:00:00"}
    r = lambda cyc, res: {"permitnum": "1-CN", "reviewtype": "Tree", "reviewcycle": str(cyc), "reviewresultdesc": res,
                          "reviewerfinishdate": "2025-01-17T00:00:00"}
    fence = "Please show and clearly label tree protection fences for all trees on the site plan."
    cs, _ = cases([c(1, header), c(1, fence + " Tree (2)"), c(1, "Add the arborist report."),
                   c(2, "Repeated correction: " + fence)], [r(2, "Corrections Required")])
    assert [i["text"] for i in cs[0]["items"]] == [fence, "Add the arborist report."]
    assert cs[0]["second_letter"] and cs[0]["repeated_item_ids"] == ["1"]


def test_pairing_rule():
    assert names_discipline("8022 - SSS Review Response OS #1.pdf", "ordinance structural")
    assert names_discipline("Tree Review Response.pdf", "tree")
    assert not names_discipline("Barry Residence Civil Comment Response.pdf", "tree")
    letter = grams("Please show and clearly label tree protection fences for all off-site trees on the site plan")
    assert quotes_letter(letter, grams("RESPONSE: show and clearly label tree protection fences for all off-site trees, done"))
    assert not quotes_letter(letter, grams("We revised the drainage plan per your comments."))
    assert not repeated("Provide the geotech report.", ["Show the tree fences on sheet C1."])


def test_mask_matches_gate_patterns():
    assert mask("call 206-555-1212 or (206) 555 1212, a@b.com") == "call [phone] or [phone], [email]"
