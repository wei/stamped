from stamped_labels.redact import names_in, redact, redact_comment


def test_email_phone_and_names_from_emails():
    letter = "Questions? Pat Q Example pat.example@seattle.gov 206-555-0100\n"
    names = names_in(letter)
    out = redact_comment("Please contact Pat Example (pat.example@seattle.gov) to start. Pat Example pat.example@seattle.gov (206)-555-0100", names)
    assert out == "Please contact [NAME] ([EMAIL]) to start."


def test_intro_phrase_and_address_and_permit_kept():
    out = redact("Per 3043024-LU and SMC 23.54.030, reach out to Jordan Sample at 1234 Example Ave SW.")
    assert "3043024-LU" in out and "SMC 23.54.030" in out
    assert "[NAME]" in out and "[ADDRESS]" in out and "Jordan" not in out and "California Ave" not in out


def test_contractor_suffix_email():
    assert "Sam Sample" in names_in("contact: sam.sample-c@seattle.gov")
