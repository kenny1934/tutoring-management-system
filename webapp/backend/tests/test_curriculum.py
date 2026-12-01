"""Tests for the curriculum suggestion endpoint.

The endpoint reads raw tables and views (academic_weeks, the curriculum
tables, the migration-125 consensus/pacing views, the migration-036
popularity view) that have no ORM models, so the fixtures create minimal
SQLite equivalents — views become plain tables with the same columns.
"""
from datetime import date

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from main import app
from models import CalendarEvent, SessionExercise, SessionLog, Student, Tutor
from auth.dependencies import get_current_user
from routers import curriculum
from tests.helpers import make_auth_token

AUTH_COOKIE = {"access_token": make_auth_token(99)}

ALIAS_C = "Center\\Courseware (Chi)\\new_math7-9EX"
ALIAS_E = "Center\\Courseware (Eng)\\new_math7-9EX"

RAW_TABLES = [
    """CREATE TABLE curriculum_grade_check_evidence (
        student_id INT, academic_year VARCHAR(20), school VARCHAR(255),
        grade VARCHAR(50), worksheet_grade VARCHAR(50), worksheet_count INT,
        first_week INT, last_week INT,
        PRIMARY KEY (student_id, academic_year, worksheet_grade))""",
    """CREATE TABLE academic_weeks (
        id INTEGER PRIMARY KEY, academic_year VARCHAR(20), week_number INT,
        week_start_date DATE, week_end_date DATE)""",
    """CREATE TABLE curriculum_concepts (
        id INTEGER PRIMARY KEY, kind VARCHAR(20), name_en VARCHAR(255),
        name_zh VARCHAR(255), grade VARCHAR(50), parent_id INT,
        display_order INT, strand VARCHAR(30), atlas_grade VARCHAR(50),
        atlas_series VARCHAR(12))""",
    """CREATE TABLE concept_code_aliases (
        id INTEGER PRIMARY KEY, concept_id INT, code_space VARCHAR(12),
        code VARCHAR(12))""",
    """CREATE TABLE school_topic_observations (
        id INTEGER PRIMARY KEY AUTOINCREMENT, school VARCHAR(255),
        grade VARCHAR(50), lang_stream VARCHAR(50), academic_year VARCHAR(20),
        week_number INT, concept_id INT, source VARCHAR(20),
        confidence DECIMAL(3,2), is_revision BOOLEAN, source_ref VARCHAR(500),
        tutor_id INT, student_id INT, session_id INT, observed_on DATE,
        action VARCHAR(20), origin VARCHAR(20), created_at TIMESTAMP,
        excluded_reason VARCHAR(20))""",
    """CREATE TABLE courseware_concepts (
        id INTEGER PRIMARY KEY, concept_id INT, file_path VARCHAR(500),
        file_basename VARCHAR(255), role VARCHAR(20), lang VARCHAR(1),
        source VARCHAR(20), confidence DECIMAL(3,2))""",
    """CREATE TABLE school_week_topic_consensus (
        school VARCHAR(255), grade VARCHAR(50), lang_stream VARCHAR(50),
        academic_year VARCHAR(20), week_number INT, concept_id INT,
        weight DECIMAL(10,2), source_count INT, sources TEXT, rank_in_week INT,
        student_count INT)""",
    """CREATE TABLE school_concept_pacing (
        school VARCHAR(255), grade VARCHAR(50), lang_stream VARCHAR(50),
        concept_id INT, years_observed INT, mean_week DECIMAL(4,1),
        min_week INT, max_week INT, week_spread DECIMAL(4,1),
        total_weight DECIMAL(10,2))""",
    """CREATE TABLE courseware_popularity_counts (
        filename VARCHAR(255), assignment_count INT, unique_student_count INT,
        latest_use DATE)""",
    """CREATE TABLE courseware_usage_detail (
        filename VARCHAR(255), original_pdf_name TEXT, exercise_type VARCHAR(50),
        session_date DATE, student_id INT, school VARCHAR(255),
        grade VARCHAR(50))""",
    """CREATE TABLE concept_links (
        id INTEGER PRIMARY KEY, from_concept_id INT, to_concept_id INT,
        kind VARCHAR(20), source VARCHAR(20), confidence DECIMAL(3,2),
        note VARCHAR(255))""",
    """CREATE TABLE exam_scope_concepts (
        id INTEGER PRIMARY KEY AUTOINCREMENT, calendar_event_id INT,
        concept_id INT, matched_text VARCHAR(500), confidence DECIMAL(3,2),
        source VARCHAR(10), created_at TIMESTAMP)""",
    """CREATE TABLE exam_rev_papers (
        id INTEGER PRIMARY KEY AUTOINCREMENT, file_path VARCHAR(500),
        match_path VARCHAR(500), file_basename VARCHAR(255),
        variant_paths TEXT, school VARCHAR(100), grade VARCHAR(20),
        lang_stream VARCHAR(10), academic_year VARCHAR(10), week_number INT,
        exam_kind VARCHAR(20), calendar_event_id INT,
        link_confidence DECIMAL(3,2), scope_source VARCHAR(10))""",
    """CREATE TABLE exam_rev_paper_concepts (
        id INTEGER PRIMARY KEY AUTOINCREMENT, paper_id INT, concept_id INT,
        confidence DECIMAL(3,2), source VARCHAR(10))""",
]


@pytest.fixture(autouse=True)
def _setup(db_session):
    # conftest only drops ORM tables between tests; these raw ones persist in
    # the shared in-memory DB, so recreate them fresh each time.
    for ddl in RAW_TABLES:
        table_name = ddl.split("(", 1)[0].split()[-1]
        db_session.execute(text(f"DROP TABLE IF EXISTS {table_name}"))
        db_session.execute(text(ddl))

    db_session.execute(text("""
        INSERT INTO academic_weeks (academic_year, week_number, week_start_date, week_end_date) VALUES
        ('2025-2026', 10, '2025-11-03', '2025-11-09'),
        ('2025-2026', 11, '2025-11-10', '2025-11-16'),
        ('2025-2026', 12, '2025-11-17', '2025-11-23')
    """))
    db_session.execute(text("""
        INSERT INTO curriculum_concepts (id, kind, name_en, name_zh, grade, display_order) VALUES
        (1, 'chapter', 'Linear Equations in One Unknown', NULL, 'F1', 4),
        (2, 'chapter', 'Percentage(I)', NULL, 'F1', 5),
        (3, 'chapter', 'Introduction to Algebra', NULL, 'F1', 3)
    """))
    db_session.execute(text("""
        INSERT INTO concept_code_aliases (concept_id, code_space, code) VALUES
        (1, 'HK_NEW', '704'), (1, 'HK_OLD', '703'),
        (2, 'HK_NEW', '705'), (3, 'HK_NEW', '703')
    """))
    db_session.execute(text(f"""
        INSERT INTO courseware_concepts
            (concept_id, file_path, file_basename, role, lang, source, confidence) VALUES
        (1, '{ALIAS_E}\\704_EX1_e.pdf',  '704_EX1_e.pdf',  'exercise', 'e', 'code', 1.0),
        (1, '{ALIAS_E}\\704_EX2_e.pdf',  '704_EX2_e.pdf',  'exercise', 'e', 'code', 1.0),
        (1, '{ALIAS_E}\\704_Rev_e.pdf',  '704_Rev_e.pdf',  'revision', 'e', 'code', 1.0),
        (1, '{ALIAS_C}\\704_EX1_c.pdf',  '704_EX1_c.pdf',  'exercise', 'c', 'code', 1.0),
        (1, 'Weekly\\704_EX1_e',         '704_EX1_e',      'exercise', 'e', 'code', 1.0),
        (1, 'C:\\Users\\someone\\704_private.pdf', '704_private.pdf', 'exercise', 'e', 'code', 1.0),
        (2, '{ALIAS_E}\\705_EX1_e.pdf',  '705_EX1_e.pdf',  'exercise', 'e', 'code', 1.0)
    """))
    db_session.execute(text("""
        INSERT INTO courseware_popularity_counts
            (filename, assignment_count, unique_student_count) VALUES
        ('704_EX1_e', 40, 20), ('704_EX2_e', 90, 45), ('704_Rev_e', 10, 8),
        ('705_EX1_e', 5, 3)
    """))
    curriculum._popularity_cache.clear()
    curriculum._school_popularity_cache.clear()
    curriculum._scope_matcher_cache.clear()
    curriculum._school_series_cache.clear()

    db_session.add(Student(id=1, student_name="Amy", school="SRL-E", grade="F1", lang_stream="E"))
    db_session.add(Student(id=2, student_name="Ben", school="SRL-E", grade="F4", lang_stream="E"))
    db_session.add(Student(id=3, student_name="Cat", school=None, grade="F1", lang_stream="E"))
    db_session.add(Student(id=4, student_name="Dan", school="SRL-E", grade=None, lang_stream="E"))
    db_session.commit()

    app.dependency_overrides[get_current_user] = lambda: Tutor(
        id=99, user_email="me@example.com", tutor_name="Me", role="Tutor",
        is_active_tutor=True,
    )
    yield
    app.dependency_overrides.pop(get_current_user, None)


def _consensus_row(db, week, concept_id, weight, year="2025-2026",
                   school="SRL-E", grade="F1", stream="E",
                   sources="assignment,prep_folder", students=2):
    db.execute(text("""
        INSERT INTO school_week_topic_consensus
            (school, grade, lang_stream, academic_year, week_number, concept_id,
             weight, source_count, sources, rank_in_week, student_count)
        VALUES (:school, :grade, :stream, :year, :week, :cid, :w, 2, :sources, 1, :n)
    """), {"school": school, "grade": grade, "stream": stream, "year": year,
           "week": week, "cid": concept_id, "w": weight, "sources": sources,
           "n": students})
    db.commit()


def _assignment_obs(db, week, concept_id, student_id, year="2025-2026",
                    school="SRL-E", grade="F1", stream="E", excluded=None):
    db.execute(text("""
        INSERT INTO school_topic_observations
            (school, grade, lang_stream, academic_year, week_number, concept_id,
             source, confidence, is_revision, source_ref, student_id, excluded_reason)
        VALUES (:school, :grade, :stream, :year, :week, :cid, 'assignment', 0.7, 0,
                :ref, :sid, :excluded)
    """), {"school": school, "grade": grade, "stream": stream, "year": year,
           "week": week, "cid": concept_id, "ref": f"session_exercise:{student_id}{week}",
           "sid": student_id, "excluded": excluded})
    db.commit()


def _get(client, student_id=1, date="2025-11-12"):
    return client.get(
        "/api/curriculum/suggestions",
        params={"student_id": student_id, "date": date},
        cookies=AUTH_COOKIE,
    )


def test_unknown_student_404(client: TestClient):
    assert _get(client, student_id=999).status_code == 404


def test_senior_grade_returns_reason(client: TestClient):
    body = _get(client, student_id=2).json()
    assert body["reason"] == "unsupported_grade"
    assert body["suggestions"] == []


def test_no_school_returns_reason(client: TestClient):
    assert _get(client, student_id=3).json()["reason"] == "no_school"


def test_date_outside_academic_weeks(client: TestClient):
    assert _get(client, date="2030-01-01").json()["reason"] == "no_academic_week"


def test_no_timeline_returns_reason(client: TestClient):
    body = _get(client).json()
    assert body["tier"] == "none"
    assert body["reason"] == "no_timeline"
    assert body["week_number"] == 11


def test_this_year_tier_ranks_files(client: TestClient, db_session):
    _consensus_row(db_session, week=11, concept_id=1, weight=3.0)
    _consensus_row(db_session, week=10, concept_id=2, weight=1.0)

    body = _get(client).json()
    assert body["tier"] == "this_year"
    assert body["revision_mode"] is False
    assert [s["concept_id"] for s in body["suggestions"]] == [1, 2]

    top = body["suggestions"][0]
    assert top["why"]["sources"] == ["assignment", "prep_folder"]
    assert top["why"]["weeks_observed"] == [11]

    files = top["files"]
    basenames = [f["file_basename"] for f in files]
    # English stream: 'e' files first; the weekly no-extension copy of
    # 704_EX1 is deduped into the canonical row; unattributable and revision
    # files rank behind exercises; popularity breaks the EX1/EX2 tie.
    assert basenames[0] == "704_EX2_e.pdf"          # exercise, pop 90
    assert basenames[1] == "704_EX1_e.pdf"          # exercise, pop 40
    assert "704_EX1_e" not in basenames             # deduped into .pdf variant
    assert "704_private.pdf" not in basenames       # not alias-form -> unusable
    assert files[0]["file_path"].startswith("Center\\")
    assert files[0]["assignment_count"] == 90
    # 'c' file ranks after all 'e' files
    assert basenames.index("704_EX1_c.pdf") > basenames.index("704_Rev_e.pdf")


def test_suggestion_counts_files_beyond_the_inline_few(
    client: TestClient, db_session, monkeypatch
):
    """Each suggestion lists only its top files, but file_count covers the
    whole topic, so the panel can say how many more there are."""
    _consensus_row(db_session, week=11, concept_id=1, weight=3.0)
    full = _get(client).json()["suggestions"][0]
    assert full["file_count"] == len(full["files"])

    monkeypatch.setattr(curriculum, "MAX_FILES_PER_CONCEPT", 2)
    capped = _get(client).json()["suggestions"][0]
    assert len(capped["files"]) == 2
    assert capped["file_count"] == full["file_count"] > 2


def test_school_usage_outranks_global_popularity(client: TestClient, db_session):
    """A file this school's students have actually been assigned beats a
    merely globally popular one; other schools' usage does not count, and
    the filename join is case-insensitive like the global popularity map."""
    _consensus_row(db_session, week=11, concept_id=1, weight=3.0)
    db_session.execute(text("""
        INSERT INTO courseware_usage_detail
            (filename, student_id, school, grade) VALUES
        ('704_EX1_E', 1, 'SRL-E', 'F1'),
        ('704_EX1_E', 1, 'SRL-E', 'F1'),
        ('704_EX1_E', 2, 'SRL-E', 'F4'),
        ('704_EX2_e', 7, 'TIS',   'F1'),
        ('704_EX2_e', 8, 'TIS',   'F1')
    """))
    db_session.commit()

    files = _get(client).json()["suggestions"][0]["files"]
    basenames = [f["file_basename"] for f in files]
    # Without school usage EX2 wins on global popularity (90 vs 40); three
    # SRL-E assignments flip the order. TIS usage stays out of the count.
    assert basenames.index("704_EX1_e.pdf") < basenames.index("704_EX2_e.pdf")
    ex1 = next(f for f in files if f["file_basename"] == "704_EX1_e.pdf")
    ex2 = next(f for f in files if f["file_basename"] == "704_EX2_e.pdf")
    assert ex1["school_assignment_count"] == 3
    assert ex1["school_student_count"] == 2      # students 1 and 2, distinct
    assert ex2["school_assignment_count"] == 0
    assert ex2["school_student_count"] == 0
    assert ex2["assignment_count"] == 90


def test_reference_school_resolves_chinese_named_folders():
    """Folders named with a school's Chinese name map to the students.school
    code (Kenny-confirmed); coded folders and non-reference paths unchanged."""
    base = "Courseware Developer 中學\\Secondary\\中學參考教材"
    assert curriculum._reference_school(f"{base}\\F1\\利瑪竇\\a.pdf") == "CMR"
    assert curriculum._reference_school(f"{base}\\F2\\東南\\b.pdf") == "TNS"
    assert curriculum._reference_school(f"{base}\\F1\\嶺南\\c.pdf") == "嶺南中學"
    assert curriculum._reference_school(f"{base}\\F2\\高美士\\d.pdf") == "高美士中葡"
    assert curriculum._reference_school(f"{base}\\F3\\SRL-E\\e.pdf") == "SRL-E"
    assert curriculum._reference_school("Center\\Courseware (Eng)\\x.pdf") is None


def test_basename_key_strips_known_extensions_only():
    """The join key the router and the observation backfill share: known
    extensions go, case folds, and an extensionless decimal code keeps its
    decimal part because a blind split on '.' would truncate it."""
    from curriculum.paths import basename_key
    assert basename_key("MAS_803_Rev.PDF") == "mas_803_rev"
    assert basename_key("Quiz_Identities (23.10.03).docx") == "quiz_identities (23.10.03)"
    assert basename_key("903.1_Percentage_e") == "903.1_percentage_e"
    assert basename_key(None) == ""


def test_files_flag_already_assigned(client: TestClient, db_session):
    _consensus_row(db_session, week=11, concept_id=1, weight=3.0)
    db_session.add(Tutor(id=50, user_email="t@example.com", tutor_name="T",
                         role="Tutor", is_active_tutor=True))
    log = SessionLog(student_id=1, tutor_id=50, session_date=date(2025, 10, 20),
                     time_slot="16:00 - 17:30", location="MSA",
                     session_status="Attended")
    db_session.add(log)
    db_session.flush()
    # raw drive-letter, extensionless AppSheet-era path — must still match the
    # suggested Center-alias .pdf variant via the stripped basename
    db_session.add(SessionExercise(
        session_id=log.id, exercise_type="Classwork", created_by="t@example.com",
        pdf_name="Z:\\Courseware (Eng)\\new_math7-9EX\\704_EX2_e"))
    db_session.commit()

    files = _get(client).json()["suggestions"][0]["files"]
    ex2 = next(f for f in files if f["file_basename"] == "704_EX2_e.pdf")
    assert ex2["student_assigned_count"] == 1
    assert ex2["student_last_assigned"] == "2025-10-20"
    ex1 = next(f for f in files if f["file_basename"] == "704_EX1_e.pdf")
    assert ex1["student_assigned_count"] == 0
    assert ex1["student_last_assigned"] is None
    # Assigned without a page range, so the whole file counts as done.
    assert ex2["student_pages_done"] is None


def test_files_list_the_pages_done_when_only_part_was_assigned(
    client: TestClient, db_session
):
    """A file given out in chunks lists every page the student has had,
    with touching chunks joined, and a custom page list stored in the
    remarks counts the same as the start and end fields. One whole-file
    assignment makes the file done whatever the other assignments covered."""
    _consensus_row(db_session, week=11, concept_id=1, weight=3.0)
    db_session.add(Tutor(id=50, user_email="t@example.com", tutor_name="T",
                         role="Tutor", is_active_tutor=True))
    logs = [
        SessionLog(student_id=1, tutor_id=50, session_date=date(2025, 10, d),
                   time_slot="16:00 - 17:30", location="MSA",
                   session_status="Attended")
        for d in (6, 13, 20)
    ]
    db_session.add_all(logs)
    db_session.flush()

    def assign(log, name, **pages):
        db_session.add(SessionExercise(
            session_id=log.id, exercise_type="Classwork",
            created_by="t@example.com",
            pdf_name=f"Z:\\Courseware (Eng)\\new_math7-9EX\\{name}", **pages))

    assign(logs[0], "704_EX2_e.pdf", page_start=1, page_end=4)
    assign(logs[1], "704_EX2_e.pdf", page_start=5, page_end=6)
    assign(logs[2], "704_EX2_e.pdf", remarks="Pages: 9 ~ 11, 13 || Q1 only")
    assign(logs[0], "704_EX1_e.pdf", page_start=2, page_end=3)
    assign(logs[1], "704_EX1_e.pdf")
    db_session.commit()

    files = _get(client).json()["suggestions"][0]["files"]
    ex2 = next(f for f in files if f["file_basename"] == "704_EX2_e.pdf")
    assert ex2["student_pages_done"] == "1-6,9-11,13"
    assert ex2["student_assigned_count"] == 3
    assert ex2["student_last_assigned"] == "2025-10-20"
    ex1 = next(f for f in files if f["file_basename"] == "704_EX1_e.pdf")
    assert ex1["student_pages_done"] is None


def test_page_list_parsing_matches_what_tutors_type():
    """The backend reads the typed page list as loosely as the frontend
    does, and a single page or a reversed simple range still reads sensibly."""
    assert curriculum._page_list_spans("1,3,5-7") == [(1, 1), (3, 3), (5, 7)]
    assert curriculum._page_list_spans("2 – 4 (not done)") == [(2, 4)]
    assert curriculum._exercise_page_spans(3, None, None) == [(3, 3)]
    assert curriculum._exercise_page_spans(6, 4, None) == [(4, 6)]
    assert curriculum._exercise_page_spans(None, None, "Just a note") is None
    assert curriculum._exercise_page_spans(None, None, "Pages: all") is None
    assert curriculum._format_page_spans(
        curriculum._merge_page_spans([(5, 6), (1, 4), (3, 3), (9, 9)])
    ) == "1-6,9"


def test_extensionless_decimal_codes_stay_distinct(client: TestClient, db_session):
    """HK-old decimal sub-codes without an extension keep their tail: 903.1
    and 903.2 must not collapse into one '903' key, the extensionless copy
    still dedupes into its .pdf variant, and the popularity join is
    case-insensitive (the view returns one arbitrary case variant)."""
    db_session.execute(text(f"""
        INSERT INTO courseware_concepts
            (concept_id, file_path, file_basename, role, lang, source, confidence) VALUES
        (2, '{ALIAS_E}\\903.1_Percentage_e',     '903.1_Percentage_e',     'exercise', 'e', 'code', 1.0),
        (2, '{ALIAS_E}\\903.1_Percentage_e.pdf', '903.1_Percentage_e.pdf', 'exercise', 'e', 'code', 1.0),
        (2, '{ALIAS_E}\\903.2_Discount_e',       '903.2_Discount_e',       'exercise', 'e', 'code', 1.0)
    """))
    db_session.execute(text("""
        INSERT INTO courseware_popularity_counts
            (filename, assignment_count, unique_student_count) VALUES
        ('903.1_PERCENTAGE_E', 7, 4)
    """))
    _consensus_row(db_session, week=11, concept_id=2, weight=3.0)
    db_session.commit()

    files = _get(client).json()["suggestions"][0]["files"]
    basenames = [f["file_basename"] for f in files]
    assert "903.1_Percentage_e.pdf" in basenames   # deduped INTO the .pdf variant
    assert "903.1_Percentage_e" not in basenames
    assert "903.2_Discount_e" in basenames         # distinct sub-code survives
    ex = next(f for f in files if f["file_basename"] == "903.1_Percentage_e.pdf")
    assert ex["assignment_count"] == 7             # case-insensitive popularity join


def test_exam_window_prefers_revision(client: TestClient, db_session):
    _consensus_row(db_session, week=11, concept_id=1, weight=3.0)
    db_session.add(CalendarEvent(
        event_id="evt1", title="F1 Math Test", school="SRL-E", grade="F1",
        event_type="Test", start_date=__import__("datetime").date(2025, 11, 20),
    ))
    db_session.commit()

    body = _get(client).json()
    assert body["revision_mode"] is True
    assert body["upcoming_exam"]["title"] == "F1 Math Test"
    assert body["suggestions"][0]["files"][0]["file_basename"] == "704_Rev_e.pdf"


def test_exam_scope_tier_overrides_timeline(client: TestClient, db_session):
    """A test whose description parses to concepts suggests THOSE concepts,
    not the timeline's guess, with the scope line as the evidence."""
    _consensus_row(db_session, week=11, concept_id=1, weight=3.0)
    db_session.add(CalendarEvent(
        event_id="evt2", title="F1 Math Test", school="SRL-E", grade="F1",
        event_type="Test", start_date=date(2025, 11, 20),
        description="Percentage(I)\nMystery topic nobody knows",
    ))
    db_session.commit()

    db_session.execute(text("""
        INSERT INTO exam_rev_papers
            (id, file_path, match_path, file_basename, school, grade,
             academic_year, week_number, exam_kind, scope_source)
        VALUES (1, 'Center\\P.pdf', 'P', 'P.pdf', 'PCMS', 'F1',
                '2024-2025', 12, 'Test', 'ai')
    """))
    db_session.execute(text("""
        INSERT INTO exam_rev_paper_concepts (paper_id, concept_id, confidence, source)
        VALUES (1, 2, 0.8, 'ai')
    """))
    db_session.commit()

    body = _get(client).json()
    assert body["tier"] == "exam_scope"
    assert body["timeline_tier"] == "this_year"   # CurriculumTab's week window
    assert body["revision_mode"] is True
    assert body["upcoming_exam"]["id"] is not None
    assert body["upcoming_exam"]["scope_concept_count"] == 1
    assert [s["concept_id"] for s in body["suggestions"]] == [2]
    why = body["suggestions"][0]["why"]
    assert why["tier"] == "exam_scope"
    assert why["scope_lines"] == ["Percentage(I)"]
    # the compact tailored-paper block rides along in revision mode
    assert [p["file_basename"] for p in body["past_papers"]] == ["P.pdf"]
    assert body["past_papers"][0]["matched_concepts"][0]["name_en"] == "Percentage(I)"
    assert body["suggestions"][0]["files"][0]["file_basename"] == "705_EX1_e.pdf"


def test_exams_list_returns_parsed_scopes(client: TestClient, db_session):
    db_session.add(CalendarEvent(
        event_id="evt3", title="SRL-E F1 Test", school="SRL-E", grade="F1",
        event_type="Test", start_date=date(2025, 10, 3),
        description="Linear Equations in One Unknown\nMystery line",
    ))
    db_session.add(CalendarEvent(
        event_id="evt4", title="SRL-E F1 Exam", school="SRL-E", grade="F1",
        event_type="Exam", start_date=date(2026, 1, 20),
    ))
    db_session.commit()

    body = client.get(
        "/api/curriculum/exams",
        params={"school": "SRL-E", "grade": "F1", "from_date": "2025-09-01"},
        cookies=AUTH_COOKIE,
    ).json()
    assert [e["event_type"] for e in body["events"]] == ["Test", "Exam"]
    test_ev = body["events"][0]
    assert [c["concept_id"] for c in test_ev["concepts"]] == [1]
    assert test_ev["concepts"][0]["name_en"] == "Linear Equations in One Unknown"
    assert test_ev["unmatched_lines"] == ["Mystery line"]
    # descriptionless events still list — the date alone matters
    assert body["events"][1]["concepts"] == []


def test_revision_pack_files_and_stored_rows(client: TestClient, db_session):
    db_session.add(CalendarEvent(
        event_id="evt5", title="SRL-E F1 Test", school="SRL-E", grade="F1",
        event_type="Test", start_date=date(2025, 11, 21),
        description="Linear Equations in One Unknown\nMystery line",
    ))
    db_session.commit()
    event_row = db_session.execute(text(
        "SELECT id FROM calendar_events WHERE event_id = 'evt5'")).fetchone()
    # a persisted AI row for the line mechanics could not read
    db_session.execute(text("""
        INSERT INTO exam_scope_concepts
            (calendar_event_id, concept_id, matched_text, confidence, source)
        VALUES (:eid, 2, 'Mystery line', 0.75, 'ai')
    """), {"eid": event_row.id})
    db_session.commit()

    body = client.get(
        f"/api/curriculum/revision-pack/{event_row.id}",
        cookies=AUTH_COOKIE,
    ).json()
    assert body["event"]["school"] == "SRL-E"
    assert [c["concept_id"] for c in body["concepts"]] == [1, 2]
    top = body["concepts"][0]
    # revision-ordered: the Rev file outranks plain exercises for a pack
    assert top["files"][0]["file_basename"] == "704_Rev_e.pdf"
    assert top["file_count"] >= 3
    ai_row = body["concepts"][1]
    assert ai_row["channel"] == "ai"
    assert ai_row["confidence"] == 0.75
    # the AI row consumed the only unreadable line
    assert body["unmatched_lines"] == []


def test_revision_pack_unknown_event_404(client: TestClient):
    resp = client.get("/api/curriculum/revision-pack/99999", cookies=AUTH_COOKIE)
    assert resp.status_code == 404


def test_revision_pack_past_papers_ranking(client: TestClient, db_session):
    # event in week 12 of 2025-2026 with scope concepts {1, 2}
    db_session.add(CalendarEvent(
        event_id="evt6", title="SRL-E F1 Exam", school="SRL-E", grade="F1",
        event_type="Exam", start_date=date(2025, 11, 21),
        description="Linear Equations in One Unknown\nPercentage(I)",
    ))
    db_session.commit()
    event_row = db_session.execute(text(
        "SELECT id FROM calendar_events WHERE event_id = 'evt6'")).fetchone()
    db_session.execute(text("""
        INSERT INTO exam_rev_papers
            (id, file_path, match_path, file_basename, variant_paths, school,
             grade, academic_year, week_number, exam_kind, scope_source)
        VALUES
        (1, 'Center\\A.pdf', 'A', 'A.pdf',
         '["Center\\\\A_ans.pdf"]', 'PCMS', 'F1', '2024-2025', 12, 'Exam', 'event'),
        (2, 'Center\\B.pdf', 'B', 'B.pdf', NULL, 'SRL-E', 'F1',
         '2024-2025', 11, 'Test', 'none'),
        (3, 'Center\\C.pdf', 'C', 'C.pdf', NULL, 'SRL-E', 'F1',
         '2024-2025', 12, 'Exam', 'event'),
        (4, 'Center\\D.pdf', 'D', 'D.pdf', NULL, 'PCMS', 'F1',
         '2024-2025', 12, 'Exam', 'none'),
        (5, 'Center\\E.pdf', 'E', 'E.pdf', NULL, 'SRL-E', 'F1',
         '2024-2025', 4, 'Test', 'none'),
        (7, 'Center\\G.pdf', 'G', 'G.pdf', NULL, 'SRL-E', 'F1',
         '2023-2024', 12, 'Exam', 'event'),
        (8, 'Center\\H.pdf', 'H', 'H.pdf', NULL, 'SRL-E', 'F1',
         '2025-2026', 13, 'Exam', 'none')
    """))
    # F: already made for this very event — leads even over C's wider overlap
    db_session.execute(text("""
        INSERT INTO exam_rev_papers
            (id, file_path, match_path, file_basename, school, grade,
             academic_year, week_number, exam_kind, calendar_event_id, scope_source)
        VALUES (6, 'Center\\F.pdf', 'F', 'F.pdf', 'SRL-E', 'F1',
                '2025-2026', 12, 'Exam', :eid, 'event')
    """), {"eid": event_row.id})
    db_session.execute(text("""
        INSERT INTO exam_rev_paper_concepts (paper_id, concept_id, confidence, source)
        VALUES (1, 1, 0.8, 'event'), (3, 1, 0.8, 'event'), (3, 2, 0.7, 'event'),
               (6, 1, 0.8, 'event'), (7, 1, 0.8, 'event'), (7, 2, 0.7, 'event')
    """))
    db_session.commit()

    body = client.get(
        f"/api/curriculum/revision-pack/{event_row.id}",
        cookies=AUTH_COOKIE,
    ).json()
    papers = body["past_papers"]
    # F: made for this event. H: same school inside this year's exam window
    # — the sitting-mate with no topic overlap still outranks everything
    # from earlier weeks. Then same school newest year first: C beats B on
    # overlap within 2024-25, and B (no topics, one week off) still beats
    # G from 2023-24 despite G's full overlap — the latest folders track
    # the current syllabus. A: other school via overlap only. D (no
    # overlap, other school) and E (same school, week too far) drop.
    assert [p["file_basename"] for p in papers] == [
        "F.pdf", "H.pdf", "C.pdf", "B.pdf", "G.pdf", "A.pdf"]
    assert [p["for_this_event"] for p in papers] == [
        True, False, False, False, False, False]
    assert [p["same_school"] for p in papers] == [
        True, True, True, True, True, False]
    assert papers[1]["matched_count"] == 0
    third = papers[2]
    assert third["matched_count"] == 2
    assert [c["concept_id"] for c in third["matched_concepts"]] == [1, 2]
    assert third["matched_concepts"][0]["name_en"] == "Linear Equations in One Unknown"
    assert papers[5]["variant_paths"] == ["Center\\A_ans.pdf"]
    # the ans variant is recognised so the frontend can attach it as the
    # answer file when the paper is added to a session
    assert papers[5]["answer_path"] == "Center\\A_ans.pdf"
    assert papers[0]["answer_path"] is None
    assert papers[3]["matched_count"] == 0


def test_revision_pack_past_papers_position_only_without_scope(
        client: TestClient, db_session):
    # descriptionless event: no scope to overlap, the same school's papers
    # from the same weeks of earlier years still surface
    db_session.add(CalendarEvent(
        event_id="evt7", title="SRL-E F1 Test", school="SRL-E", grade="F1",
        event_type="Test", start_date=date(2025, 11, 12),
    ))
    db_session.commit()
    event_row = db_session.execute(text(
        "SELECT id FROM calendar_events WHERE event_id = 'evt7'")).fetchone()
    db_session.execute(text("""
        INSERT INTO exam_rev_papers
            (id, file_path, match_path, file_basename, school, grade,
             academic_year, week_number, exam_kind, scope_source)
        VALUES (1, 'Center\\B.pdf', 'B', 'B.pdf', 'SRL-E', 'F1',
                '2024-2025', 11, 'Test', 'none')
    """))
    db_session.commit()

    body = client.get(
        f"/api/curriculum/revision-pack/{event_row.id}",
        cookies=AUTH_COOKIE,
    ).json()
    assert [p["file_basename"] for p in body["past_papers"]] == ["B.pdf"]


def test_last_year_fallback(client: TestClient, db_session):
    _consensus_row(db_session, week=12, concept_id=1, weight=2.0, year="2024-2025")

    body = _get(client).json()
    assert body["tier"] == "last_year"
    assert body["suggestions"][0]["concept_id"] == 1


def test_pacing_fallback(client: TestClient, db_session):
    db_session.execute(text("""
        INSERT INTO school_concept_pacing
            (school, grade, lang_stream, concept_id, years_observed, mean_week,
             min_week, max_week, week_spread, total_weight)
        VALUES ('SRL-E', 'F1', 'E', 3, 2, 12.0, 10, 14, 1.5, 4.2)
    """))
    db_session.commit()

    body = _get(client).json()
    assert body["tier"] == "pacing"
    top = body["suggestions"][0]
    assert top["concept_id"] == 3
    assert top["why"]["mean_week"] == 12.0
    assert top["why"]["years_observed"] == 2
    # Concept 3 has no usable files yet: still surfaced, with its name.
    assert top["name_en"] == "Introduction to Algebra"
    assert top["files"] == []


def test_week_decay_prefers_current_week(client: TestClient, db_session):
    # Concept 2 has more raw weight but two weeks ago; concept 1 is current.
    _consensus_row(db_session, week=11, concept_id=1, weight=2.0)
    _consensus_row(db_session, week=9, concept_id=2, weight=4.0)

    body = _get(client).json()
    # week 9 is outside the w-2..w decay window's DB filter lower bound (9)
    # but 2.0*1.0 > 4.0*0.35, so the current-week concept still wins.
    assert body["suggestions"][0]["concept_id"] == 1


def test_requires_auth(client: TestClient):
    resp = client.get("/api/curriculum/suggestions", params={"student_id": 1})
    assert resp.status_code in (401, 403)


# ---------------------------------------------------------------------------
# Concept vocabulary
# ---------------------------------------------------------------------------

def test_list_concepts_with_codes(client: TestClient):
    body = client.get("/api/curriculum/concepts", cookies=AUTH_COOKIE).json()
    assert len(body) == 3
    # ordered by display_order: Algebra (3) before Linear Equations (4)
    assert [c["id"] for c in body] == [3, 1, 2]
    linear = next(c for c in body if c["id"] == 1)
    assert {(a["code_space"], a["code"]) for a in linear["codes"]} == {
        ("HK_NEW", "704"), ("HK_OLD", "703")}


def test_list_concepts_equivalent_ids_both_directions(client: TestClient, db_session):
    # stored once (1 -> 3); both concepts must report each other, and
    # prerequisite rows must not leak into equivalent_ids
    db_session.execute(text("""
        INSERT INTO concept_links (from_concept_id, to_concept_id, kind, source, confidence) VALUES
        (1, 3, 'equivalent', 'xser', 0.9),
        (1, 2, 'prerequisite', 'manual', 1.0)
    """))
    db_session.commit()
    body = client.get("/api/curriculum/concepts", cookies=AUTH_COOKIE).json()
    by_id = {c["id"]: c for c in body}
    assert by_id[1]["equivalent_ids"] == [3]
    assert by_id[3]["equivalent_ids"] == [1]
    assert by_id[2]["equivalent_ids"] == []


def test_list_concepts_prerequisites_are_directional(client: TestClient, db_session):
    # 3 (Intro to Algebra) is a prerequisite of 1 (Linear Equations); the edge
    # must appear as builds_on on the dependent and leads_to on the
    # prerequisite — never mirrored, never leaking into equivalent_ids.
    db_session.execute(text("""
        INSERT INTO concept_links (from_concept_id, to_concept_id, kind, source, confidence) VALUES
        (3, 1, 'prerequisite', 'manual', 1.0),
        (1, 2, 'prerequisite', 'manual', 0.7),
        (1, 3, 'equivalent', 'xser', 0.9)
    """))
    db_session.commit()
    body = client.get("/api/curriculum/concepts", cookies=AUTH_COOKIE).json()
    by_id = {c["id"]: c for c in body}
    assert by_id[1]["builds_on_ids"] == [3]
    assert by_id[1]["leads_to_ids"] == [2]
    assert by_id[3]["builds_on_ids"] == []
    assert by_id[3]["leads_to_ids"] == [1]
    assert by_id[2]["builds_on_ids"] == [1]
    assert by_id[2]["leads_to_ids"] == []
    # equivalence unaffected by prerequisite rows
    assert by_id[1]["equivalent_ids"] == [3]


def test_list_concepts_carries_atlas_fields(client: TestClient, db_session):
    db_session.execute(text(
        "UPDATE curriculum_concepts SET strand = 'algebra', atlas_grade = NULL WHERE id = 1"
    ))
    db_session.execute(text("""
        INSERT INTO curriculum_concepts
            (id, kind, name_en, grade, display_order, strand, atlas_grade, atlas_series)
        VALUES (4, 'extension', 'Sequences', NULL, NULL, 'algebra', 'F2', 'HK')
    """))
    db_session.commit()
    body = client.get("/api/curriculum/concepts", cookies=AUTH_COOKIE).json()
    by_id = {c["id"]: c for c in body}
    assert by_id[1]["strand"] == "algebra"
    assert by_id[1]["display_order"] == 4
    assert by_id[1]["atlas_series"] is None
    assert by_id[4]["grade"] is None
    assert by_id[4]["atlas_grade"] == "F2"
    assert by_id[4]["atlas_series"] == "HK"


# ---------------------------------------------------------------------------
# Free search
# ---------------------------------------------------------------------------

def _search(client, **params):
    return client.get("/api/curriculum/search", params=params, cookies=AUTH_COOKIE)


def test_search_requires_some_filter(client: TestClient):
    assert _search(client).status_code == 400


def test_search_by_code_ranks_exact_match_first(client: TestClient):
    # '703' is an exact code on concept 1 (HK_OLD) AND concept 3 (HK_NEW):
    # both code matches come before any name matches.
    body = _search(client, q="703").json()
    assert [c["concept_id"] for c in body["concepts"]] == [1, 3]
    files = body["concepts"][0]["files"]
    assert files and files[0]["file_path"].startswith("Center\\")


def test_search_by_name(client: TestClient):
    body = _search(client, q="Percentage").json()
    assert [c["concept_id"] for c in body["concepts"]] == [2]
    assert body["concepts"][0]["evidence"] is None


def test_search_by_school_scope(client: TestClient, db_session):
    _consensus_row(db_session, week=10, concept_id=1, weight=3.0)
    _consensus_row(db_session, week=11, concept_id=2, weight=1.0)

    body = _search(client, school="SRL-E", grade="F1",
                   academic_year="2025-2026", week_from=1, week_to=20).json()
    assert body["academic_year"] == "2025-2026"
    assert [c["concept_id"] for c in body["concepts"]] == [1, 2]
    assert body["concepts"][0]["evidence"]["weight"] == 3.0
    assert body["concepts"][0]["evidence"]["weeks_observed"] == [10]


def test_search_concept_plus_scope_annotates_evidence(client: TestClient, db_session):
    _consensus_row(db_session, week=10, concept_id=1, weight=3.0)

    body = _search(client, q="Linear", school="SRL-E", grade="F1",
                   academic_year="2025-2026").json()
    assert body["concepts"][0]["concept_id"] == 1
    assert body["concepts"][0]["evidence"]["weight"] == 3.0


def test_search_role_filter(client: TestClient):
    body = _search(client, concept_id=1, role="revision").json()
    basenames = [f["file_basename"] for f in body["concepts"][0]["files"]]
    assert basenames == ["704_Rev_e.pdf"]


REF_ROOT = "Courseware Developer 中學\\中學參考教材\\F1"


def _seed_reference_scans(db_session):
    from sqlalchemy import text
    db_session.execute(text(f"""
        INSERT INTO courseware_concepts
            (concept_id, file_path, file_basename, role, lang, source, confidence) VALUES
        (1, '{REF_ROOT}\\SRL-E\\Ws_Linear Equations (23.10.01).pdf',
            'Ws_Linear Equations (23.10.01).pdf', 'exercise', 'e', 'ai', 0.85),
        (1, '{REF_ROOT}\\PCMS\\Ws_一元一次方程 (24.01.05).pdf',
            'Ws_一元一次方程 (24.01.05).pdf', 'exercise', 'c', 'ai', 0.85)
    """))
    db_session.commit()


def test_search_scoped_school_scans_rank_first(client: TestClient, db_session):
    """A school's own reference scans outrank even full-confidence courseware."""
    _seed_reference_scans(db_session)
    body = _search(client, concept_id=1, school="SRL-E", grade="F1").json()
    files = body["concepts"][0]["files"]
    assert files[0]["file_basename"] == "Ws_Linear Equations (23.10.01).pdf"
    assert files[0]["from_school"] is True
    assert files[0]["school_code"] == "SRL-E"
    pcms = next(f for f in files if f["school_code"] == "PCMS")
    assert pcms["from_school"] is False
    assert body["concepts"][0]["file_count"] == len(files)


def test_search_unscoped_keeps_confidence_order(client: TestClient, db_session):
    """Without a school scope no scan is boosted; code files stay on top."""
    _seed_reference_scans(db_session)
    body = _search(client, concept_id=1).json()
    files = body["concepts"][0]["files"]
    assert files[0]["file_basename"] == "704_EX2_e.pdf"
    assert all(f["from_school"] is False for f in files)


# ---------------------------------------------------------------------------
# Flywheel observations
# ---------------------------------------------------------------------------

def _confirm(client, **overrides):
    payload = {"student_id": 1, "concept_id": 1, "session_date": "2025-11-12"}
    payload.update(overrides)
    return client.post("/api/curriculum/observations", json=payload, cookies=AUTH_COOKIE)


def test_confirm_creates_observation(client: TestClient, db_session):
    resp = _confirm(client)
    assert resp.status_code == 200
    body = resp.json()
    assert body["created"] is True
    assert body["week_number"] == 11
    row = db_session.execute(text(
        "SELECT school, grade, lang_stream, source, confidence, is_revision, source_ref "
        "FROM school_topic_observations WHERE id = :id"), {"id": body["id"]}).fetchone()
    assert (row.school, row.grade, row.lang_stream) == ("SRL-E", "F1", "E")
    assert row.source == "tutor_confirm"
    assert float(row.confidence) == 1.0
    assert not row.is_revision
    assert row.source_ref.startswith("tutor:99:student:1:")


def test_confirm_is_idempotent_per_tutor_week(client: TestClient, db_session):
    first = _confirm(client).json()
    second = _confirm(client).json()
    assert second["created"] is False
    assert second["id"] == first["id"]
    count = db_session.execute(text(
        "SELECT COUNT(*) FROM school_topic_observations")).scalar()
    assert count == 1


def test_accept_suggestion_lower_confidence(client: TestClient, db_session):
    body = _confirm(client, action="accept_suggestion").json()
    conf = db_session.execute(text(
        "SELECT confidence FROM school_topic_observations WHERE id = :id"),
        {"id": body["id"]}).scalar()
    assert float(conf) == 0.7


def test_confirm_feeds_suggestions_via_consensus(client: TestClient, db_session):
    """A tutor confirm becomes visible timeline evidence (the flywheel).

    SQLite has no consensus VIEW, so mirror what migration 125 derives from
    the observation the confirm just inserted."""
    body = _confirm(client, is_revision=False).json()
    obs = db_session.execute(text(
        "SELECT school, grade, lang_stream, academic_year, week_number, concept_id, confidence "
        "FROM school_topic_observations WHERE id = :id"), {"id": body["id"]}).fetchone()
    _consensus_row(db_session, week=obs.week_number, concept_id=obs.concept_id,
                   weight=float(obs.confidence), year=obs.academic_year,
                   school=obs.school, grade=obs.grade, stream=obs.lang_stream,
                   sources="tutor_confirm")
    sugg = _get(client).json()
    assert sugg["tier"] == "this_year"
    assert sugg["suggestions"][0]["concept_id"] == obs.concept_id
    assert sugg["suggestions"][0]["why"]["sources"] == ["tutor_confirm"]


def test_confirm_guards(client: TestClient):
    assert _confirm(client, student_id=999).status_code == 404
    assert _confirm(client, concept_id=999).status_code == 404
    assert _confirm(client, student_id=3).status_code == 400          # no school
    assert _confirm(client, student_id=4).status_code == 400          # no grade
    assert _confirm(client, session_date="2030-01-01").status_code == 400  # no week


def test_delete_own_confirmation_only(client: TestClient, db_session):
    body = _confirm(client).json()
    # someone else's confirm
    db_session.execute(text("""
        INSERT INTO school_topic_observations
            (school, grade, lang_stream, academic_year, week_number, concept_id,
             source, confidence, is_revision, source_ref)
        VALUES ('SRL-E', 'F1', 'E', '2025-2026', 11, 2,
                'tutor_confirm', 1.0, 0, 'tutor:42:student:1:confirm')
    """))
    other_id = db_session.execute(text("SELECT MAX(id) FROM school_topic_observations")).scalar()
    # backfilled row is never deletable
    db_session.execute(text("""
        INSERT INTO school_topic_observations
            (school, grade, lang_stream, academic_year, week_number, concept_id,
             source, confidence, is_revision, source_ref)
        VALUES ('SRL-E', 'F1', 'E', '2025-2026', 11, 2, 'sheet', 0.85, 0, 'x')
    """))
    backfill_id = db_session.execute(text("SELECT MAX(id) FROM school_topic_observations")).scalar()
    db_session.commit()

    assert client.delete(f"/api/curriculum/observations/{body['id']}",
                         cookies=AUTH_COOKIE).status_code == 200
    assert client.delete(f"/api/curriculum/observations/{other_id}",
                         cookies=AUTH_COOKIE).status_code == 403
    assert client.delete(f"/api/curriculum/observations/{backfill_id}",
                         cookies=AUTH_COOKIE).status_code == 404
    remaining = db_session.execute(text(
        "SELECT COUNT(*) FROM school_topic_observations")).scalar()
    assert remaining == 2


# ---------------------------------------------------------------------------
# Explorer data
# ---------------------------------------------------------------------------

def test_timeline(client: TestClient, db_session):
    from datetime import date, timedelta

    _consensus_row(db_session, week=10, concept_id=1, weight=3.0)
    _consensus_row(db_session, week=10, concept_id=2, weight=1.0)
    # A week window around the real "now" so the current-week marker resolves
    # (generous span absorbs the HK/local timezone difference).
    db_session.execute(text("""
        INSERT INTO academic_weeks (academic_year, week_number, week_start_date, week_end_date)
        VALUES ('2025-2026', 44, :start, :end)
    """), {"start": (date.today() - timedelta(days=3)).isoformat(),
           "end": (date.today() + timedelta(days=3)).isoformat()})
    db_session.execute(text("""
        INSERT INTO school_topic_observations
            (school, grade, lang_stream, academic_year, week_number, concept_id,
             source, confidence, is_revision, source_ref)
        VALUES ('SRL-E', 'F1', 'E', '2025-2026', 10, 1, 'sheet', 0.85, 0, 'x')
    """))
    db_session.execute(text("""
        INSERT INTO school_concept_pacing
            (school, grade, lang_stream, concept_id, years_observed, mean_week,
             min_week, max_week, week_spread, total_weight)
        VALUES ('SRL-E', 'F1', 'E', 1, 3, 10.5, 9, 12, 1.1, 6.0)
    """))
    db_session.commit()

    # The endpoint reads every rank and re-ranks by merged weight, so the
    # view's own rank_in_week does not decide the order: concept 1 (3.0)
    # leads concept 2 (1.0) either way.
    db_session.execute(text(
        "UPDATE school_week_topic_consensus SET rank_in_week = 2 WHERE concept_id = 2"))
    db_session.commit()

    body = client.get("/api/curriculum/timeline", params={
        "school": "SRL-E", "grade": "F1", "lang_stream": "E",
        "academic_year": "2025-2026",
    }, cookies=AUTH_COOKIE).json()
    assert body["academic_year"] == "2025-2026"
    assert body["years_available"] == ["2025-2026"]
    assert len(body["weeks"]) == 1
    wk = body["weeks"][0]
    assert wk["week_number"] == 10
    assert [c["concept_id"] for c in wk["concepts"]] == [1, 2]
    assert wk["concepts"][0]["name_en"] == "Linear Equations in One Unknown"
    assert body["pacing"][0]["mean_week"] == 10.5
    # Requested year is the current one, so the "now" marker is present.
    assert body["current_week"] == 44
    # Calendar dates for every week of the requested year (fixture seeds
    # weeks 10-12 plus the synthetic "now" week 44).
    assert [w["week_number"] for w in body["week_dates"]] == [10, 11, 12, 44]
    assert body["week_dates"][0]["start_date"] == "2025-11-03"
    assert body["week_dates"][0]["end_date"] == "2025-11-09"

    # A past year gets no "now" marker.
    past = client.get("/api/curriculum/timeline", params={
        "school": "SRL-E", "grade": "F1", "lang_stream": "E",
        "academic_year": "2024-2025",
    }, cookies=AUTH_COOKIE).json()
    assert past["current_week"] is None


def test_timeline_merges_null_stream_partition(client: TestClient, db_session):
    """The consensus/pacing views rank per lang_stream partition, and
    NULL-stream rows (e.g. confirms for a student with no stream recorded)
    form their own partition — the endpoint must merge them so a concept
    never appears twice in one week or carries two pacing bands."""
    _consensus_row(db_session, week=10, concept_id=1, weight=3.0)  # stream E
    _consensus_row(db_session, week=10, concept_id=1, weight=2.0, stream=None,
                   sources="tutor_confirm")                        # NULL partition
    _consensus_row(db_session, week=10, concept_id=2, weight=4.0)
    db_session.execute(text("""
        INSERT INTO school_concept_pacing
            (school, grade, lang_stream, concept_id, years_observed, mean_week,
             min_week, max_week, week_spread, total_weight)
        VALUES ('SRL-E', 'F1', 'E',  1, 2, 10.0, 9, 11, 1.0, 6.0),
               ('SRL-E', 'F1', NULL, 1, 1, 12.0, 11, 13, 0.5, 2.0)
    """))
    db_session.commit()

    body = client.get("/api/curriculum/timeline", params={
        "school": "SRL-E", "grade": "F1", "lang_stream": "E",
        "academic_year": "2025-2026",
    }, cookies=AUTH_COOKIE).json()

    wk = body["weeks"][0]
    assert [c["concept_id"] for c in wk["concepts"]] == [1, 2]  # 5.0 beats 4.0
    merged = wk["concepts"][0]
    assert merged["weight"] == 5.0
    assert merged["rank"] == 1
    assert merged["sources"] == ["assignment", "prep_folder", "tutor_confirm"]
    assert wk["concepts"][1]["rank"] == 2

    assert len(body["pacing"]) == 1
    band = body["pacing"][0]
    assert band["mean_week"] == 10.5                 # (10.0*6 + 12.0*2) / 8
    assert (band["min_week"], band["max_week"]) == (9, 13)
    assert band["years_observed"] == 2


def test_coverage(client: TestClient, db_session):
    db_session.execute(text("""
        INSERT INTO school_topic_observations
            (school, grade, lang_stream, academic_year, week_number, concept_id,
             source, confidence, is_revision, source_ref)
        VALUES
        ('SRL-E', 'F1', 'E', '2025-2026', 10, 1, 'sheet', 0.85, 0, 'x'),
        ('SRL-E', 'F1', 'E', '2025-2026', 11, 1, 'tutor_confirm', 1.0, 0, 'tutor:99:student:1:confirm'),
        ('PCMS', 'F2', 'C', '2024-2025', 5, 2, 'assignment', 0.7, 0, 'y')
    """))
    db_session.commit()

    body = client.get("/api/curriculum/coverage", cookies=AUTH_COOKIE).json()
    assert len(body) == 2
    srl = next(r for r in body if r["school"] == "SRL-E")
    assert srl["weeks_observed"] == 2
    assert srl["total_weight"] == 1.85
    assert srl["tutor_confirms"] == 1


def _timeline(client, **params):
    return client.get("/api/curriculum/timeline", params={
        "school": "SRL-E", "grade": "F1", "lang_stream": "E",
        "academic_year": "2025-2026", **params,
    }, cookies=AUTH_COOKIE).json()


def test_timeline_flags_a_topic_only_one_student_stands_behind(
        client: TestClient, db_session):
    _consensus_row(db_session, week=10, concept_id=1, weight=0.7,
                   sources="assignment", students=1)
    _consensus_row(db_session, week=10, concept_id=2, weight=1.05,
                   sources="assignment", students=2)
    _consensus_row(db_session, week=10, concept_id=3, weight=0.6,
                   sources="prep_folder", students=0)

    concepts = {c["concept_id"]: c for c in _timeline(client)["weeks"][0]["concepts"]}
    assert concepts[1]["thin"] is True
    assert concepts[1]["student_count"] == 1
    assert concepts[2]["thin"] is False
    # A prep folder is somebody saying what the school is on, so it is never thin.
    assert concepts[3]["thin"] is False


def test_timeline_tie_goes_to_the_topic_with_more_students(client: TestClient, db_session):
    # Both reach the capped weight, which used to leave the lower id on top.
    _consensus_row(db_session, week=10, concept_id=1, weight=1.4,
                   sources="assignment", students=3)
    _consensus_row(db_session, week=10, concept_id=2, weight=1.4,
                   sources="assignment", students=13)

    wk = _timeline(client)["weeks"][0]
    assert [c["concept_id"] for c in wk["concepts"]] == [2, 1]


def test_timeline_tie_goes_to_the_topic_of_the_grade(client: TestClient, db_session):
    db_session.execute(text(
        "UPDATE curriculum_concepts SET grade = 'F2' WHERE id = 1"))
    db_session.commit()
    # Concept 1 is an F2 chapter with the lower id, which used to win the tie.
    _consensus_row(db_session, week=10, concept_id=1, weight=0.7)
    _consensus_row(db_session, week=10, concept_id=2, weight=0.7)

    wk = _timeline(client)["weeks"][0]
    assert [c["concept_id"] for c in wk["concepts"]] == [2, 1]


def test_timeline_tie_goes_to_the_topic_the_school_was_already_on(
        client: TestClient, db_session):
    _consensus_row(db_session, week=10, concept_id=2, weight=0.7)
    _consensus_row(db_session, week=11, concept_id=1, weight=0.7)
    _consensus_row(db_session, week=11, concept_id=2, weight=0.7)

    weeks = {w["week_number"]: w for w in _timeline(client)["weeks"]}
    assert [c["concept_id"] for c in weeks[11]["concepts"]] == [2, 1]


def test_suggestions_count_students_across_the_window(client: TestClient, db_session):
    _consensus_row(db_session, week=11, concept_id=1, weight=0.7,
                   sources="assignment", students=1)
    _consensus_row(db_session, week=10, concept_id=2, weight=0.7,
                   sources="assignment", students=1)
    _consensus_row(db_session, week=11, concept_id=2, weight=0.7,
                   sources="assignment", students=1)
    _assignment_obs(db_session, week=11, concept_id=1, student_id=1)
    # Two different students in two different weeks: each week alone has one
    # student, but the evidence line covers both weeks.
    _assignment_obs(db_session, week=10, concept_id=2, student_id=1)
    _assignment_obs(db_session, week=11, concept_id=2, student_id=4)
    # Set-aside evidence does not count as a second student.
    _assignment_obs(db_session, week=11, concept_id=1, student_id=4,
                    excluded="grade_check")

    why = {s["concept_id"]: s["why"] for s in _get(client).json()["suggestions"]}
    assert why[1]["student_count"] == 1
    assert why[1]["thin"] is True
    assert why[2]["student_count"] == 2
    assert why[2]["thin"] is False


def test_suggestion_tie_goes_to_the_students_grade(client: TestClient, db_session):
    db_session.execute(text(
        "UPDATE curriculum_concepts SET grade = 'F2' WHERE id = 1"))
    db_session.commit()
    _consensus_row(db_session, week=11, concept_id=1, weight=0.7)
    _consensus_row(db_session, week=11, concept_id=2, weight=0.7)

    body = _get(client).json()
    assert [s["concept_id"] for s in body["suggestions"]] == [2, 1]


def test_coverage_ignores_set_aside_evidence(client: TestClient, db_session):
    _assignment_obs(db_session, week=10, concept_id=1, student_id=1)
    _assignment_obs(db_session, week=11, concept_id=1, student_id=1,
                    excluded="grade_check")

    body = client.get("/api/curriculum/coverage", cookies=AUTH_COOKIE).json()
    assert body[0]["weeks_observed"] == 1


def _as_admin():
    app.dependency_overrides[get_current_user] = lambda: Tutor(
        id=99, user_email="me@example.com", tutor_name="Me", role="Admin",
        is_active_tutor=True,
    )


def _current_week(db_session):
    from datetime import date, timedelta
    db_session.execute(text("""
        INSERT INTO academic_weeks (academic_year, week_number, week_start_date, week_end_date)
        VALUES ('2025-2026', 44, :start, :end)
    """), {"start": (date.today() - timedelta(days=3)).isoformat(),
           "end": (date.today() + timedelta(days=3)).isoformat()})
    db_session.commit()


def test_grade_check_is_admin_only(client: TestClient):
    assert client.get("/api/curriculum/grade-check",
                      cookies=AUTH_COOKIE).status_code == 403


def _grade_evidence(db, student_id=1, year="2025-2026", lower_count=2):
    db.execute(text("""
        INSERT INTO curriculum_grade_check_evidence
        (student_id, academic_year, school, grade, worksheet_grade,
         worksheet_count, first_week, last_week)
        VALUES (:student, :year, 'TIS', 'F2', 'F1', :lower, 5, 7),
               (:student, :year, 'TIS', 'F2', 'F2', 1, 5, 7)
    """), {"student": student_id, "year": year, "lower": lower_count})
    db.commit()


@pytest.mark.parametrize("lower_count", [2, 3])
def test_grade_check_uses_worksheet_counts_not_deduplicated_topics(
        client: TestClient, db_session, lower_count):
    _as_admin()
    _current_week(db_session)
    db_session.execute(text("UPDATE students SET grade = 'F2' WHERE id = 1"))
    db_session.execute(text("UPDATE curriculum_concepts SET grade = 'F2' WHERE id = 2"))
    db_session.commit()
    # One topic/week each used to tie and incorrectly display F2.
    for week, cid in ((5, 2), (7, 1)):
        _assignment_obs(db_session, week=week, concept_id=cid, student_id=1,
                        grade="F2", excluded="grade_check")
    _grade_evidence(db_session, lower_count=lower_count)
    _grade_evidence(db_session, student_id=4, year="2024-2025")

    body = client.get("/api/curriculum/grade-check", cookies=AUTH_COOKIE).json()
    assert body["academic_year"] == "2025-2026"
    assert len(body["students"]) == 1
    student = body["students"][0]
    assert student["student_id"] == 1
    assert student["grade"] == "F2"
    assert student["worksheet_grade"] == "F1"
    assert student["worksheet_count"] == lower_count
    assert student["total_worksheets"] == lower_count + 1
    assert (student["first_week"], student["last_week"]) == (5, 7)


def test_grade_check_drops_a_student_once_their_grade_is_corrected(
        client: TestClient, db_session):
    _as_admin()
    _current_week(db_session)
    _grade_evidence(db_session)
    # The snapshot was filed under F2, but the record now says F1 again.
    body = client.get("/api/curriculum/grade-check", cookies=AUTH_COOKIE).json()
    assert body["students"] == []


# ---------------------------------------------------------------------------
# The question on the collapsed strip
# ---------------------------------------------------------------------------

def _asked_elsewhere(client, key="school_progress.asked.routine", n=1, tag="other"):
    """Pretend the tutor was already asked about n other school weeks today."""
    events = [{"event_key": key, "dedupe_key": f"sp-ask:{tag}{i}|F1|E|2025-2026|11:day"}
              for i in range(n)]
    return client.post("/api/events", json={"events": events}, cookies=AUTH_COOKIE)


def test_confirm_records_provenance(client: TestClient, db_session):
    body = _confirm(client, session_id=555, origin="strip").json()
    row = db_session.execute(text("""
        SELECT tutor_id, student_id, session_id, observed_on, action, origin
        FROM school_topic_observations WHERE id = :id"""), {"id": body["id"]}).fetchone()
    assert row.tutor_id == 99
    assert row.student_id == 1
    assert row.session_id == 555
    assert str(row.observed_on).startswith("2025-11-12")
    assert (row.action, row.origin) == ("confirm", "strip")


def test_ask_is_blind_when_nothing_is_known(client: TestClient):
    """No timeline at all is the question worth asking most."""
    ask = _get(client).json()["ask"]
    assert (ask["state"], ask["reason_class"]) == ("ask", "blind")
    assert ask["combo_key"] == "SRL-E|F1|E|2025-2026|11"


def test_ask_is_routine_when_the_timeline_has_rows(client: TestClient, db_session):
    _consensus_row(db_session, week=11, concept_id=1, weight=2.0)
    ask = _get(client).json()["ask"]
    assert (ask["state"], ask["reason_class"]) == ("ask", "routine")


def test_answer_turns_the_question_into_a_statement(client: TestClient, db_session):
    _consensus_row(db_session, week=11, concept_id=1, weight=2.0)
    _confirm(client)
    ask = _get(client).json()["ask"]
    assert ask["state"] == "answered"
    assert ask["reason_class"] is None
    assert ask["answered_on"] == "2025-11-12"
    assert ask["concept_id"] == 1
    assert ask["name_en"] == "Linear Equations in One Unknown"


def test_answer_goes_stale_and_asks_again(client: TestClient, db_session):
    """Four days on, the school may have moved. Same week, lighter question."""
    _consensus_row(db_session, week=11, concept_id=1, weight=2.0)
    _confirm(client, session_date="2025-11-10")
    ask = _get(client, date="2025-11-14").json()["ask"]
    assert (ask["state"], ask["reason_class"]) == ("stale", "stale")
    assert ask["answered_on"] == "2025-11-10"


def test_two_classes_on_different_topics_keep_the_question_open(
    client: TestClient, db_session
):
    """One answer closes the prompt. It does not close the question."""
    db_session.add(Student(id=5, student_name="Eve", school="SRL-E",
                           grade="F1", lang_stream="E"))
    db_session.commit()
    _consensus_row(db_session, week=11, concept_id=1, weight=2.0)
    _confirm(client, student_id=1, concept_id=1)
    _confirm(client, student_id=5, concept_id=2)
    ask = _get(client).json()["ask"]
    assert ask["split"] is True
    assert (ask["state"], ask["reason_class"]) == ("ask", "split")


def test_daily_cap_stops_asking(client: TestClient, db_session):
    _consensus_row(db_session, week=11, concept_id=1, weight=2.0)
    _asked_elsewhere(client, n=3)
    ask = _get(client).json()["ask"]
    assert ask["state"] == "none"
    assert ask["reason_class"] is None


def test_routine_questions_leave_a_slot_for_a_blind_one(client: TestClient, db_session):
    """Two routine asks spend the routine budget, not the whole day's."""
    _asked_elsewhere(client, n=2)
    _consensus_row(db_session, week=11, concept_id=1, weight=2.0)
    assert _get(client).json()["ask"]["state"] == "none"      # routine, budget gone
    db_session.execute(text("DELETE FROM school_week_topic_consensus"))
    db_session.commit()
    assert _get(client).json()["ask"]["reason_class"] == "blind"  # still gets through


def test_answering_frees_a_slot(client: TestClient, db_session):
    _consensus_row(db_session, week=11, concept_id=1, weight=2.0)
    _asked_elsewhere(client, n=3)
    _confirm(client, student_id=1, concept_id=1, session_date="2025-11-12")
    # That answer closes this school week, so read the budget through another
    # student's week: the refund is what lets a fourth question be asked.
    db_session.add(Student(id=6, student_name="Fay", school="PCMS",
                           grade="F1", lang_stream="E"))
    db_session.commit()
    ask = _get(client, student_id=6).json()["ask"]
    assert ask["state"] == "ask"


def test_two_days_unanswered_stops_the_question_for_the_week(
    client: TestClient, db_session
):
    from datetime import timedelta
    from constants import today_hk
    from models import FeatureEvent

    _consensus_row(db_session, week=11, concept_id=1, weight=2.0)
    combo = "SRL-E|F1|E|2025-2026|11"
    for back in (1, 2):
        day = today_hk() - timedelta(days=back)
        db_session.add(FeatureEvent(
            tutor_id=99, event_key="school_progress.asked.routine",
            dedupe_key=f"99:sp-ask:{combo}:{day.isoformat()}", event_day=day))
    db_session.commit()
    assert _get(client).json()["ask"]["state"] == "none"


def test_still_on_this_moves_the_answer_forward(client: TestClient, db_session):
    """A repeat answer later in the week is the same fact, dated later."""
    _consensus_row(db_session, week=11, concept_id=1, weight=2.0)
    first = _confirm(client, session_date="2025-11-10").json()
    again = _confirm(client, session_date="2025-11-14").json()
    assert again["created"] is False and again["id"] == first["id"]
    observed = db_session.execute(text(
        "SELECT observed_on FROM school_topic_observations WHERE id = :id"),
        {"id": first["id"]}).scalar()
    assert str(observed).startswith("2025-11-14")
    # And the question that prompted it is settled again.
    assert _get(client, date="2025-11-14").json()["ask"]["state"] == "answered"


def test_revision_paper_metadata_matches_and_access(db_session, monkeypatch):
    from routers import materials
    from services.revision_paper_search import paper_candidates
    from fastapi import HTTPException

    for idx, grade in enumerate(("F2", "F3", "F2"), 1):
        db_session.execute(text("""
            INSERT INTO exam_rev_papers (file_path, file_basename, grade, academic_year, school)
            VALUES (:path, 'Rev1.pdf', :grade, '2025-2026', 'Example School')
        """), {"grade": grade, "path": rf"Secondary\{idx}\Rev1.pdf"})
        db_session.execute(text("""
            INSERT INTO exam_rev_paper_concepts (paper_id, concept_id, source, confidence)
            VALUES (:id, 1, 'event', 0.8)
        """), {"id": idx})
    db_session.execute(text("UPDATE curriculum_concepts SET strand='algebra', name_zh='方程' WHERE id=1"))
    query = "Form 2 Example algebra revision 2025/26"
    hits = paper_candidates(db_session, query)
    assert len(hits) == 2
    assert hits[0][1] == ["F2", "Example School", "2025-2026", "Exam scope includes Algebra (Linear Equations in One Unknown)"]
    assert len(paper_candidates(db_session, "S2 方程")) == 2
    assert not paper_candidates(db_session, query + " absent")
    assert not paper_candidates(db_session, query, ".docx")

    user = object()
    def resolve(action, payload, who):
        assert action == "resolve" and who is user
        if payload["path"] == hits[0][0]:
            raise HTTPException(404)
        return {"share": "developer", "file_id": 23}

    monkeypatch.setattr(materials, "request_materials", resolve)
    request = materials.RevisionPaperSearch(q=query)
    assert materials.revision_papers(request, user, db_session)["papers"] == [
        {"share": "developer", "file_id": 23, "catalogue_facts": hits[1][1]}]
    def forbidden(*args):
        raise HTTPException(403)
    monkeypatch.setattr(materials, "request_materials", forbidden)
    assert materials.revision_papers(request, user, db_session) == {"papers": []}


def test_revision_search_continuation_skips_stale(monkeypatch):
    from fastapi import HTTPException
    from routers import materials
    monkeypatch.setattr(materials, "paper_candidates", lambda *_: [(str(i), []) for i in range(10)])
    def resolve(action, body, user):
        value = int(body["path"])
        if value not in (2, 3, 5, 8):
            raise HTTPException(404)
        return {"share": "developer", "file_id": value, "ext": ".pdf"}
    monkeypatch.setattr(materials, "request_materials", resolve)
    first = materials.revision_papers(materials.RevisionPaperSearch(q="F2"), None, None)
    assert [p["file_id"] for p in first["papers"]] == [2, 3, 5]
    assert first["next_offset"] == 6
    last = materials.revision_papers(materials.RevisionPaperSearch(q="F2", offset=first["next_offset"]), None, None)
    assert [p["file_id"] for p in last["papers"]] == [8]
    assert "next_offset" not in last


def test_catalogue_key_checks_both_files(db_session, monkeypatch):
    from routers import materials
    from fastapi import HTTPException
    import json
    rel = r"Secondary\School\Rev1.pdf"
    worksheet = "[Courseware Developer 中學]\\" + rel
    companion = r"Secondary\School\Rev1 (Answer).pdf"
    db_session.execute(text("INSERT INTO exam_rev_papers (match_path, variant_paths) VALUES (:path,:variants)"),
                       {"path": rel, "variants": json.dumps([r"Secondary\Ans\Rev1.docx", companion])})
    data = materials.ResolveMaterial(path=worksheet)
    checked = []
    def resolve(action, payload, user):
        checked.append(payload["path"])
        return {"share": "developer", "ext": ".pdf", "file_id": 18, "nas_path": payload["path"]}
    monkeypatch.setattr(materials, "request_materials", resolve)
    answer = materials.paired_answer(data, None, db_session)["answer"]
    assert checked == [worksheet, "[Courseware Developer 中學]\\" + companion]
    assert answer["fileId"] == 18
    def deny(*args):
        raise HTTPException(403)
    monkeypatch.setattr(materials, "request_materials", deny)
    with pytest.raises(HTTPException) as exc:
        materials.paired_answer(data, None, db_session)
    assert exc.value.status_code == 403


def test_revision_search_bounds_missing_path_checks_and_can_resume(monkeypatch):
    from fastapi import HTTPException
    from routers import materials
    monkeypatch.setattr(materials, "paper_candidates", lambda *_: [(str(i), []) for i in range(14)])
    checked = []
    def resolve(action, payload, user):
        checked.append(payload["path"])
        if len(checked) <= 12:
            raise HTTPException(404)
        return {"share": "developer", "ext": ".pdf", "file_id": len(checked)}
    monkeypatch.setattr(materials, "request_materials", resolve)
    first = materials.revision_papers(materials.RevisionPaperSearch(q="F2"), None, None)
    assert first == {"papers": [], "next_offset": 12}
    assert len(checked) == 12
    last = materials.revision_papers(materials.RevisionPaperSearch(q="F2", offset=12), None, None)
    assert len(last["papers"]) == 2
    assert "next_offset" not in last
