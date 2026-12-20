from rules.link import parse_start, run_tag

TAG = run_tag("3f1c9a52-8d4e-4b7a-9c61-2e5f0d8a7b13")


def upd(text, chat_type="private", chat_id=42):
    return {"update_id": 1, "message": {"text": text, "chat": {"id": chat_id, "type": chat_type}}}


def test_tag_is_32_hex_and_stable():
    assert len(TAG) == 32 and int(TAG, 16) >= 0 and TAG == run_tag("3f1c9a52-8d4e-4b7a-9c61-2e5f0d8a7b13")


def test_tag_matches_browser_sha256():
    # same as the page: SHA-256("abcdefgh") hex, first 32 chars
    assert run_tag("abcdefgh") == "9c56cc51b374c3ba189210d5b6d4bf57"


def test_start_with_tag_links_the_chat():
    assert parse_start(upd(f"/start {TAG}")) == (42, TAG)


def test_bare_start_or_other_text_gives_chat_without_tag():
    assert parse_start(upd("/start")) == (42, None)
    assert parse_start(upd("hello")) == (42, None)
    assert parse_start(upd(f"/start {TAG} extra")) == (42, None)


def test_bad_tag_is_ignored():
    assert parse_start(upd("/start not-a-tag")) == (42, None)
    assert parse_start(upd("/start " + TAG.upper())) == (42, None)


def test_only_private_chats():
    assert parse_start(upd(f"/start {TAG}", chat_type="group")) is None
    assert parse_start({"edited_message": {}}) is None
    assert parse_start({"message": {"chat": {"id": "42", "type": "private"}}}) is None
    assert parse_start("junk") is None
