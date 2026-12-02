from types import SimpleNamespace
import json

import fitz
import pytest
from fastapi import HTTPException

from routers import materials
from scripts.build_curriculum_pages import build
from services.curriculum_pages import candidates


@pytest.fixture
def index(tmp_path, monkeypatch):
    stem = "808_EX4_practice_e"
    path = tmp_path / (stem + ".pdf")
    with fitz.open() as doc:
        for i, text in enumerate(["Find the sum of the ages.", "Find the distance.",
                                  "Peter has coins. How many are there?", "Answers: coins. How many?"], 1):
            doc.new_page().insert_text((40, 50), f"{stem}_{i}/4\n{text}")
        doc.save(path)
    row = dict(share="center", rel=path.name, en="Linear Equations in Two Unknowns",
               zh="二元一次方程", grade="F2", lang="e", concept=1)
    output = tmp_path / "index.json"
    output.write_text(json.dumps(build([row], {"center": tmp_path})))
    monkeypatch.setenv("CURRICULUM_PAGE_TUTOR", "5")
    monkeypatch.setenv("CURRICULUM_PAGE_INDEX", str(output))


def test_semantics_and_physical_page(index):
    hits = candidates("find coin problems for F2 simultaneous equations")
    assert [hit["page"] for hit in hits] == [3]
    assert not candidates("F3 simultaneous equations coin problems")
    assert not candidates("F2 simultaneous equations coin problems with answers")
    assert not candidates("F2 simultaneous equations coin problems", "developer")


@pytest.mark.parametrize("reply,visible", [("valid", True), ("old-provider", False), ("changed", False),
                                          ("revoked", False), ("removed", False)])
def test_hint_requires_authoritative_confirmation(index, monkeypatch, reply, visible):
    def resolve(action, payload, user):
        assert action == "resolve"
        assert payload["path"].startswith("[Center]/")
        if reply in ("revoked", "removed"):
            raise HTTPException(403 if reply == "revoked" else 404)
        file = dict(share="center", ext=".pdf", page_count=4, file_id=1)
        if reply != "old-provider":
            file["verified_hash"] = payload["expected_hash"] if reply == "valid" else "b"*64
        return file
    monkeypatch.setattr(materials, "request_materials", resolve)
    result = materials.curriculum_page(materials.CurriculumPageQuery(q="808 coin word problems"), SimpleNamespace(id=5))
    assert bool(result["match"]) == visible
    if visible:
        assert result["match"]["curriculum_page"]["page"] == 3
        assert "verified_hash" not in result["match"]


def test_other_tutors_do_not_lookup_trial_pages(index, monkeypatch):
    monkeypatch.setattr(materials, "request_materials", lambda *args: pytest.fail("unexpected provider request"))
    assert materials.curriculum_page(materials.CurriculumPageQuery(q="808 coin word problems"),
                                     SimpleNamespace(id=6)) == {"match": None}


def test_release_enables_lookup_for_other_tutors_and_checks_their_grants(index, monkeypatch):
    monkeypatch.setenv("CURRICULUM_PAGE_TUTOR", "all")
    checked = []

    def deny(action, payload, user):
        checked.append(user.id)
        raise HTTPException(403)

    monkeypatch.setattr(materials, "request_materials", deny)
    result = materials.curriculum_page(materials.CurriculumPageQuery(q="808 coin word problems"), SimpleNamespace(id=6))
    assert checked == [6]
    assert result == {"match": None}
