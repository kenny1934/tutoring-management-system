"""
Tests for session-related business logic.

Covers:
- Makeup chain traversal (_find_root_original_session, _find_root_original_session_date)
- Batch root date resolution (batch_find_root_original_session_dates)
- 60-day makeup deadline rule enforcement
- Session ownership verification
"""
import pytest
from datetime import date, timedelta
from fastapi import HTTPException
from sqlalchemy.orm import Session

from models import SessionLog, Student, Tutor, Enrollment
from routers.sessions import _find_root_original_session, _verify_session_ownership
from utils.makeup_validators import (
    is_summer_session,
    assert_summer_reschedule_deadline,
    validate_makeup_constraints,
)
from utils.response_builders import _find_root_original_session_date, batch_find_root_original_session_dates
from tests.helpers import make_auth_token


# ============================================================================
# Test Fixtures
# ============================================================================

@pytest.fixture
def sample_tutor(db_session: Session) -> Tutor:
    """Create a test tutor."""
    tutor = Tutor(
        user_email="tutor@example.com",
        tutor_name="Test Tutor",
        default_location="Main Center",
        role="Tutor",
    )
    db_session.add(tutor)
    db_session.commit()
    db_session.refresh(tutor)
    return tutor


@pytest.fixture
def sample_student(db_session: Session) -> Student:
    """Create a test student."""
    student = Student(
        school_student_id="STU001",
        student_name="Test Student",
        grade="F4",
        phone="12345678",
        school="Test High School",
    )
    db_session.add(student)
    db_session.commit()
    db_session.refresh(student)
    return student


@pytest.fixture
def sample_enrollment(db_session: Session, sample_student: Student, sample_tutor: Tutor) -> Enrollment:
    """Create a test enrollment."""
    enrollment = Enrollment(
        student_id=sample_student.id,
        tutor_id=sample_tutor.id,
        assigned_day="Monday",
        assigned_time="15:00-16:00",
        location="Main Center",
        lessons_paid=10,
        payment_date=date.today(),
        first_lesson_date=date.today(),
        payment_status="Paid",
        enrollment_type="Regular",
    )
    db_session.add(enrollment)
    db_session.commit()
    db_session.refresh(enrollment)
    return enrollment


# ============================================================================
# Makeup Chain Traversal Tests
# ============================================================================

class TestFindRootOriginalSession:
    """Tests for _find_root_original_session() function."""

    def test_no_chain_returns_self(
        self, db_session: Session, sample_enrollment: Enrollment, sample_tutor: Tutor
    ):
        """Session with no make_up_for_id returns itself."""
        session = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 3, 2),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Scheduled",
        )
        db_session.add(session)
        db_session.commit()
        db_session.refresh(session)

        result = _find_root_original_session(session, db_session)

        assert result.id == session.id
        assert result.session_date == date(2026, 3, 2)

    def test_simple_chain_returns_root(
        self, db_session: Session, sample_enrollment: Enrollment, sample_tutor: Tutor
    ):
        """A <- B: calling with B returns A."""
        # Original session A
        session_a = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 5),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Pending Make-up",
        )
        db_session.add(session_a)
        db_session.commit()
        db_session.refresh(session_a)

        # Makeup session B for A
        session_b = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 15),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Scheduled",
            make_up_for_id=session_a.id,
        )
        db_session.add(session_b)
        db_session.commit()
        db_session.refresh(session_b)

        result = _find_root_original_session(session_b, db_session)

        assert result.id == session_a.id
        assert result.session_date == date(2026, 1, 5)

    def test_deep_chain_returns_root(
        self, db_session: Session, sample_enrollment: Enrollment, sample_tutor: Tutor
    ):
        """A <- B <- C <- D: calling with D returns A."""
        # Original session A
        session_a = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 5),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Pending Make-up",
        )
        db_session.add(session_a)
        db_session.commit()
        db_session.refresh(session_a)

        # Chain: B <- A
        session_b = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 15),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Pending Make-up",
            make_up_for_id=session_a.id,
        )
        db_session.add(session_b)
        db_session.commit()
        db_session.refresh(session_b)

        # Chain: C <- B
        session_c = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 25),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Pending Make-up",
            make_up_for_id=session_b.id,
        )
        db_session.add(session_c)
        db_session.commit()
        db_session.refresh(session_c)

        # Chain: D <- C
        session_d = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 2, 5),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Scheduled",
            make_up_for_id=session_c.id,
        )
        db_session.add(session_d)
        db_session.commit()
        db_session.refresh(session_d)

        result = _find_root_original_session(session_d, db_session)

        assert result.id == session_a.id
        assert result.session_date == date(2026, 1, 5)

    def test_orphaned_chain_returns_last_valid(
        self, db_session: Session, sample_enrollment: Enrollment, sample_tutor: Tutor
    ):
        """Session with non-existent make_up_for_id returns itself."""
        session = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 2, 10),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Scheduled",
            make_up_for_id=99999,  # Non-existent session
        )
        db_session.add(session)
        db_session.commit()
        db_session.refresh(session)

        result = _find_root_original_session(session, db_session)

        # Returns the session itself since parent doesn't exist
        assert result.id == session.id

    def test_circular_reference_breaks_loop(
        self, db_session: Session, sample_enrollment: Enrollment, sample_tutor: Tutor
    ):
        """Circular reference (data corruption) does not cause infinite loop."""
        # Create session A
        session_a = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 5),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Pending Make-up",
        )
        db_session.add(session_a)
        db_session.commit()
        db_session.refresh(session_a)

        # Create session B pointing to A
        session_b = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 15),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Pending Make-up",
            make_up_for_id=session_a.id,
        )
        db_session.add(session_b)
        db_session.commit()
        db_session.refresh(session_b)

        # CORRUPT DATA: Make A point back to B (circular reference)
        session_a.make_up_for_id = session_b.id
        db_session.commit()

        # Should not hang - visited set breaks the loop
        result = _find_root_original_session(session_b, db_session)

        # Result should be one of the sessions in the loop
        assert result.id in [session_a.id, session_b.id]


class TestFindRootOriginalSessionDate:
    """Tests for _find_root_original_session_date() function."""

    def test_non_makeup_returns_none(
        self, db_session: Session, sample_enrollment: Enrollment, sample_tutor: Tutor
    ):
        """Non-makeup session (no make_up_for_id) returns None."""
        session = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 3, 2),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Scheduled",
        )
        db_session.add(session)
        db_session.commit()
        db_session.refresh(session)

        result = _find_root_original_session_date(session, db_session)

        assert result is None

    def test_simple_chain_returns_root_date(
        self, db_session: Session, sample_enrollment: Enrollment, sample_tutor: Tutor
    ):
        """A <- B: returns A's date."""
        session_a = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 5),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Pending Make-up",
        )
        db_session.add(session_a)
        db_session.commit()
        db_session.refresh(session_a)

        session_b = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 15),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Scheduled",
            make_up_for_id=session_a.id,
        )
        db_session.add(session_b)
        db_session.commit()
        db_session.refresh(session_b)

        result = _find_root_original_session_date(session_b, db_session)

        assert result == date(2026, 1, 5)

    def test_deep_chain_returns_root_date(
        self, db_session: Session, sample_enrollment: Enrollment, sample_tutor: Tutor
    ):
        """A <- B <- C: returns A's date."""
        session_a = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 1),  # Root date
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Pending Make-up",
        )
        db_session.add(session_a)
        db_session.commit()
        db_session.refresh(session_a)

        session_b = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 15),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Pending Make-up",
            make_up_for_id=session_a.id,
        )
        db_session.add(session_b)
        db_session.commit()
        db_session.refresh(session_b)

        session_c = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 2, 1),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Scheduled",
            make_up_for_id=session_b.id,
        )
        db_session.add(session_c)
        db_session.commit()
        db_session.refresh(session_c)

        result = _find_root_original_session_date(session_c, db_session)

        assert result == date(2026, 1, 1)  # Root session A's date


# ============================================================================
# 60-Day Makeup Deadline Rule Tests
# ============================================================================

class TestMakeupDeadlineRule:
    """
    Tests for the 60-day makeup deadline rule.

    The rule: Makeup must be scheduled within 60 days of the ROOT original session.
    Super Admin can override this restriction.
    """

    def test_within_60_days_allowed(
        self, db_session: Session, sample_enrollment: Enrollment, sample_tutor: Tutor
    ):
        """Makeup within 60 days should be allowed."""
        original_date = date(2026, 1, 1)
        makeup_date = date(2026, 2, 15)  # 45 days later

        session = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=original_date,
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Pending Make-up",
        )
        db_session.add(session)
        db_session.commit()
        db_session.refresh(session)

        root = _find_root_original_session(session, db_session)
        days_since_original = (makeup_date - root.session_date).days

        assert days_since_original == 45
        assert days_since_original <= 60  # Within limit

    def test_exactly_60_days_allowed(
        self, db_session: Session, sample_enrollment: Enrollment, sample_tutor: Tutor
    ):
        """Makeup at exactly 60 days should be allowed (> 60, not >= 60)."""
        original_date = date(2026, 1, 1)
        makeup_date = date(2026, 3, 2)  # 60 days later

        session = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=original_date,
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Pending Make-up",
        )
        db_session.add(session)
        db_session.commit()
        db_session.refresh(session)

        root = _find_root_original_session(session, db_session)
        days_since_original = (makeup_date - root.session_date).days

        assert days_since_original == 60
        assert not (days_since_original > 60)  # Should pass the rule

    def test_61_days_exceeds_limit(
        self, db_session: Session, sample_enrollment: Enrollment, sample_tutor: Tutor
    ):
        """Makeup at 61 days should exceed the limit for regular users."""
        original_date = date(2026, 1, 1)
        makeup_date = date(2026, 3, 3)  # 61 days later

        session = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=original_date,
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Pending Make-up",
        )
        db_session.add(session)
        db_session.commit()
        db_session.refresh(session)

        root = _find_root_original_session(session, db_session)
        days_since_original = (makeup_date - root.session_date).days

        assert days_since_original == 61
        assert days_since_original > 60  # Exceeds limit

    def test_chain_uses_root_date_for_calculation(
        self, db_session: Session, sample_enrollment: Enrollment, sample_tutor: Tutor
    ):
        """
        For chained makeups, the 60-day rule should count from the ROOT original.

        A (Jan 1) <- B (Jan 30) <- C (Mar 15)
        C is 73 days from A, so should be blocked (not 44 days from B).
        """
        # Root original session A
        session_a = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 1),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Pending Make-up",
        )
        db_session.add(session_a)
        db_session.commit()
        db_session.refresh(session_a)

        # First makeup B
        session_b = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 30),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Pending Make-up",
            make_up_for_id=session_a.id,
        )
        db_session.add(session_b)
        db_session.commit()
        db_session.refresh(session_b)

        # Proposed second makeup C date
        proposed_makeup_date = date(2026, 3, 15)

        # Find root from B (where the user would be scheduling makeup)
        root = _find_root_original_session(session_b, db_session)

        # Verify root is A
        assert root.id == session_a.id

        # Calculate days from root
        days_since_original = (proposed_makeup_date - root.session_date).days

        # Should be 73 days from Jan 1, not 44 days from Jan 30
        assert days_since_original == 73
        assert days_since_original > 60  # Should be blocked

        # Verify that if we only counted from immediate parent, it would pass
        days_from_immediate = (proposed_makeup_date - session_b.session_date).days
        assert days_from_immediate == 44
        assert days_from_immediate <= 60  # Would pass if we used wrong date

    def test_deep_chain_deadline_calculation(
        self, db_session: Session, sample_enrollment: Enrollment, sample_tutor: Tutor
    ):
        """
        Deep chain: A <- B <- C <- D, D should count from A's date.
        """
        # A: Jan 1
        session_a = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 1),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Pending Make-up",
        )
        db_session.add(session_a)
        db_session.commit()
        db_session.refresh(session_a)

        # B: Jan 15 (makeup for A)
        session_b = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 15),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Pending Make-up",
            make_up_for_id=session_a.id,
        )
        db_session.add(session_b)
        db_session.commit()
        db_session.refresh(session_b)

        # C: Jan 30 (makeup for B)
        session_c = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 30),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Pending Make-up",
            make_up_for_id=session_b.id,
        )
        db_session.add(session_c)
        db_session.commit()
        db_session.refresh(session_c)

        # Proposed D date: Feb 28 (58 days from A - within limit)
        proposed_date_ok = date(2026, 2, 28)

        root = _find_root_original_session(session_c, db_session)
        assert root.id == session_a.id

        days_ok = (proposed_date_ok - root.session_date).days
        assert days_ok == 58
        assert days_ok <= 60  # Should pass

        # Proposed D date: Mar 5 (63 days from A - exceeds limit)
        proposed_date_blocked = date(2026, 3, 5)
        days_blocked = (proposed_date_blocked - root.session_date).days
        assert days_blocked == 63
        assert days_blocked > 60  # Should be blocked


# ============================================================================
# Summer Reschedule Deadline (31 August) Tests
# ============================================================================

class TestSummerRescheduleDeadline:
    """
    Summer sessions bypass the Regular-enrollment deadline and 60-day makeup
    rules; their single constraint is landing on or before 31 August of the
    summer year.
    """

    @pytest.fixture
    def summer_enrollment(self, db_session: Session, sample_student: Student, sample_tutor: Tutor) -> Enrollment:
        enrollment = Enrollment(
            student_id=sample_student.id,
            tutor_id=sample_tutor.id,
            assigned_day="Mon",
            assigned_time="15:00-16:00",
            location="Main Center",
            lessons_paid=8,
            payment_date=date(2026, 6, 15),
            first_lesson_date=date(2026, 7, 6),
            payment_status="Paid",
            enrollment_type="Summer",
        )
        db_session.add(enrollment)
        db_session.commit()
        db_session.refresh(enrollment)
        return enrollment

    def _summer_session(self, db_session, summer_enrollment, sample_tutor, session_date):
        session = SessionLog(
            enrollment_id=summer_enrollment.id,
            student_id=summer_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=session_date,
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Rescheduled - Pending Make-up",
        )
        db_session.add(session)
        db_session.commit()
        db_session.refresh(session)
        return session

    def test_summer_enrollment_detected(self, db_session, summer_enrollment, sample_tutor):
        session = self._summer_session(db_session, summer_enrollment, sample_tutor, date(2026, 7, 6))
        assert is_summer_session(session) is True

    def test_summer_publish_marker_detected(self):
        """summer_session_id alone marks a session as summer (no enrollment needed)."""
        session = SessionLog(summer_session_id=123)
        assert is_summer_session(session) is True

    def test_regular_session_not_summer(self, db_session, sample_enrollment, sample_tutor):
        session = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 5),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Scheduled",
        )
        db_session.add(session)
        db_session.commit()
        db_session.refresh(session)
        assert is_summer_session(session) is False

    def test_on_or_before_31_august_allowed(self, db_session, summer_enrollment, sample_tutor):
        session = self._summer_session(db_session, summer_enrollment, sample_tutor, date(2026, 7, 6))
        # No exception on or before the deadline
        assert_summer_reschedule_deadline(session, date(2026, 8, 31))

    def test_after_31_august_blocked(self, db_session, summer_enrollment, sample_tutor):
        session = self._summer_session(db_session, summer_enrollment, sample_tutor, date(2026, 7, 6))
        with pytest.raises(HTTPException) as exc_info:
            assert_summer_reschedule_deadline(session, date(2026, 9, 1))
        assert exc_info.value.status_code == 400
        assert exc_info.value.detail["error"] == "SUMMER_DEADLINE_EXCEEDED"
        assert exc_info.value.detail["summer_deadline"] == "2026-08-31"

    def test_override_allows_september(self, db_session, summer_enrollment, sample_tutor):
        """
        Admins and Super Admins can move a summer session into September. The
        validator does not know about roles, so the routers decide who
        qualifies and pass can_override.
        """
        session = self._summer_session(db_session, summer_enrollment, sample_tutor, date(2026, 7, 6))
        # No exception with the override
        assert_summer_reschedule_deadline(session, date(2026, 9, 1), can_override=True)

    def test_makeup_constraints_override_allows_september(
        self, db_session, summer_enrollment, sample_tutor
    ):
        """
        The override reaches the summer deadline through the shared validator,
        which is the path the make-up modal takes.
        """
        origin = self._summer_session(db_session, summer_enrollment, sample_tutor, date(2026, 8, 20))
        validate_makeup_constraints(
            db=db_session,
            student_id=summer_enrollment.student_id,
            consume_session=origin,
            target_date=date(2026, 9, 5),
            target_time_slot="15:00-16:00",
            target_location="Main Center",
            can_override_summer_deadline=True,
        )

    def test_holiday_override_does_not_unlock_summer_deadline(
        self, db_session, summer_enrollment, sample_tutor
    ):
        """
        is_admin only authorizes a holiday booking. Exam revision passes it as
        True for every enroller, so it must not carry the summer override with
        it.
        """
        origin = self._summer_session(db_session, summer_enrollment, sample_tutor, date(2026, 8, 20))
        with pytest.raises(HTTPException) as exc_info:
            validate_makeup_constraints(
                db=db_session,
                student_id=summer_enrollment.student_id,
                consume_session=origin,
                target_date=date(2026, 9, 5),
                target_time_slot="15:00-16:00",
                target_location="Main Center",
                is_admin=True,
            )
        assert exc_info.value.detail["error"] == "SUMMER_DEADLINE_EXCEEDED"

    def test_makeup_constraints_allow_summer_past_60_days(
        self, db_session, summer_enrollment, sample_enrollment, sample_tutor
    ):
        """
        A summer make-up 61 days after the origin, on the student's regular
        slot past the (ended) Regular enrollment, must pass validation as long
        as it lands on or before 31 August. This is the reported bug: the
        Regular-enrollment deadline check used to demand an extension request.
        """
        origin = self._summer_session(db_session, summer_enrollment, sample_tutor, date(2026, 7, 1))
        target = date(2026, 8, 31)  # 61 days later, Monday (regular slot day)
        assert (target - origin.session_date).days == 61

        validate_makeup_constraints(
            db=db_session,
            student_id=summer_enrollment.student_id,
            consume_session=origin,
            target_date=target,
            target_time_slot="15:00-16:00",
            target_location="Main Center",
        )

    def test_makeup_constraints_block_summer_after_31_august(
        self, db_session, summer_enrollment, sample_tutor
    ):
        origin = self._summer_session(db_session, summer_enrollment, sample_tutor, date(2026, 8, 20))
        with pytest.raises(HTTPException) as exc_info:
            validate_makeup_constraints(
                db=db_session,
                student_id=summer_enrollment.student_id,
                consume_session=origin,
                target_date=date(2026, 9, 5),
                target_time_slot="15:00-16:00",
                target_location="Main Center",
            )
        assert exc_info.value.detail["error"] == "SUMMER_DEADLINE_EXCEEDED"


# ============================================================================
# Batch Root Date Resolution Tests
# ============================================================================

class TestBatchFindRootOriginalSessionDates:
    """Tests for batch_find_root_original_session_dates() function."""

    def test_empty_list_returns_empty(self, db_session):
        """Empty session list should return empty dict."""
        result = batch_find_root_original_session_dates([], db_session)
        assert result == {}

    def test_no_makeups_returns_empty(self, db_session, sample_enrollment, sample_student, sample_tutor):
        """Sessions without make_up_for_id should return empty dict."""
        session = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_student.id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 5),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Scheduled",
        )
        db_session.add(session)
        db_session.commit()
        db_session.refresh(session)

        result = batch_find_root_original_session_dates([session], db_session)
        assert result == {}

    def test_simple_chain(self, db_session, sample_enrollment, sample_student, sample_tutor):
        """A -> B makeup chain: B should resolve to A's date."""
        session_a = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_student.id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 5),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Rescheduled - Pending Make-up",
        )
        db_session.add(session_a)
        db_session.commit()
        db_session.refresh(session_a)

        session_b = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_student.id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 12),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Make-up Class",
            make_up_for_id=session_a.id,
        )
        db_session.add(session_b)
        db_session.commit()
        db_session.refresh(session_b)

        result = batch_find_root_original_session_dates([session_a, session_b], db_session)
        assert session_b.id in result
        assert result[session_b.id] == date(2026, 1, 5)
        assert session_a.id not in result  # A is not a makeup

    def test_deep_chain(self, db_session, sample_enrollment, sample_student, sample_tutor):
        """A -> B -> C chain: both B and C should resolve to A's date."""
        session_a = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_student.id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 5),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Rescheduled - Pending Make-up",
        )
        db_session.add(session_a)
        db_session.commit()
        db_session.refresh(session_a)

        session_b = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_student.id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 12),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Rescheduled - Pending Make-up",
            make_up_for_id=session_a.id,
        )
        db_session.add(session_b)
        db_session.commit()
        db_session.refresh(session_b)

        session_c = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_student.id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 19),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Make-up Class",
            make_up_for_id=session_b.id,
        )
        db_session.add(session_c)
        db_session.commit()
        db_session.refresh(session_c)

        result = batch_find_root_original_session_dates([session_b, session_c], db_session)
        assert result[session_b.id] == date(2026, 1, 5)
        assert result[session_c.id] == date(2026, 1, 5)

    def test_mixed_list(self, db_session, sample_enrollment, sample_student, sample_tutor):
        """Mix of regular and makeup sessions: only makeups appear in result."""
        regular = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_student.id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 5),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Scheduled",
        )
        original = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_student.id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 12),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Rescheduled - Pending Make-up",
        )
        db_session.add_all([regular, original])
        db_session.commit()
        db_session.refresh(regular)
        db_session.refresh(original)

        makeup = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_student.id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 19),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Make-up Class",
            make_up_for_id=original.id,
        )
        db_session.add(makeup)
        db_session.commit()
        db_session.refresh(makeup)

        result = batch_find_root_original_session_dates([regular, original, makeup], db_session)
        assert len(result) == 1
        assert makeup.id in result
        assert result[makeup.id] == date(2026, 1, 12)


# ============================================================================
# Session Ownership Verification Tests
# ============================================================================

class TestVerifySessionOwnership:
    """Tests for _verify_session_ownership helper."""

    def test_owner_allowed(self, db_session, sample_enrollment, sample_student, sample_tutor):
        """Session owner should pass verification."""
        session = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_student.id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 5),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Scheduled",
        )
        db_session.add(session)
        db_session.commit()

        # Should not raise
        _verify_session_ownership(session, sample_tutor)

    def test_admin_allowed(self, db_session, sample_enrollment, sample_student, sample_tutor):
        """Admin should be allowed to modify any session."""
        session = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_student.id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 5),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Scheduled",
        )
        db_session.add(session)
        db_session.commit()

        admin = Tutor(
            user_email="admin@test.com",
            tutor_name="Admin User",
            role="Admin",
            default_location="Main Center",
        )
        db_session.add(admin)
        db_session.commit()

        # Admin should not raise even though they don't own the session
        _verify_session_ownership(session, admin)

    def test_non_owner_rejected(self, db_session, sample_enrollment, sample_student, sample_tutor):
        """Non-owner, non-admin should be rejected."""
        session = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_student.id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 5),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Scheduled",
        )
        db_session.add(session)
        db_session.commit()

        other_tutor = Tutor(
            user_email="other@test.com",
            tutor_name="Other Tutor",
            role="Tutor",
            default_location="Main Center",
        )
        db_session.add(other_tutor)
        db_session.commit()

        with pytest.raises(HTTPException) as exc_info:
            _verify_session_ownership(session, other_tutor)
        assert exc_info.value.status_code == 403
        assert "modify" in exc_info.value.detail

    def test_custom_action_in_message(self, db_session, sample_enrollment, sample_student, sample_tutor):
        """Custom action parameter should appear in error message."""
        session = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_student.id,
            tutor_id=sample_tutor.id,
            session_date=date(2026, 1, 5),
            time_slot="15:00-16:00",
            location="Main Center",
            session_status="Scheduled",
        )
        db_session.add(session)
        db_session.commit()

        other_tutor = Tutor(
            user_email="other@test.com",
            tutor_name="Other Tutor",
            role="Tutor",
            default_location="Main Center",
        )
        db_session.add(other_tutor)
        db_session.commit()

        with pytest.raises(HTTPException) as exc_info:
            _verify_session_ownership(session, other_tutor, action="rate")
        assert "rate" in exc_info.value.detail


# ============================================================================
# Shared Helper for Integration Tests
# ============================================================================

def _seed_session_with_actor(db_session, actor_role="Tutor"):
    """Create owner tutor, actor tutor (with given role), student, enrollment, and a scheduled session.

    Returns (session, token) where token authenticates as the actor.
    """
    owner = Tutor(
        user_email="owner@test.com", tutor_name="Owner Tutor",
        role="Tutor", default_location="Main Center",
    )
    actor = Tutor(
        user_email=f"{actor_role.lower()}@test.com", tutor_name=f"Test {actor_role}",
        role=actor_role, default_location="Main Center",
    )
    student = Student(
        school_student_id="STU999", student_name="Test Student",
        grade="F4", phone="12345678", school="Test School",
    )
    db_session.add_all([owner, actor, student])
    db_session.commit()
    db_session.refresh(owner)
    db_session.refresh(actor)
    db_session.refresh(student)

    enrollment = Enrollment(
        student_id=student.id, tutor_id=owner.id,
        assigned_day="Monday", assigned_time="15:00-16:00",
        location="Main Center", lessons_paid=10,
        payment_date=date.today(), first_lesson_date=date.today(),
        payment_status="Paid", enrollment_type="Regular",
    )
    db_session.add(enrollment)
    db_session.commit()
    db_session.refresh(enrollment)

    session = SessionLog(
        enrollment_id=enrollment.id, student_id=student.id,
        tutor_id=owner.id, session_date=date.today(),
        time_slot="15:00-16:00", location="Main Center",
        session_status="Scheduled",
    )
    db_session.add(session)
    db_session.commit()
    db_session.refresh(session)

    token = make_auth_token(actor.id)
    return session, token


# ============================================================================
# Non-Owner Tutor Action Tests (Integration)
# ============================================================================

class TestNonOwnerTutorActions:
    """
    Integration tests verifying any authenticated tutor can perform
    reschedule/sick-leave/weather-cancelled/undo/schedule-makeup
    on sessions they don't own.
    """

    def test_non_owner_can_reschedule(self, client, db_session):
        """Non-owner tutor should be able to reschedule another tutor's session."""
        session, token = _seed_session_with_actor(db_session)
        resp = client.patch(
            f"/api/sessions/{session.id}/reschedule",
            cookies={"access_token": token},
        )
        assert resp.status_code == 200
        assert "Pending Make-up" in resp.json()["session_status"]

    def test_non_owner_can_mark_sick_leave(self, client, db_session):
        """Non-owner tutor should be able to mark sick leave on another tutor's session."""
        session, token = _seed_session_with_actor(db_session)
        resp = client.patch(
            f"/api/sessions/{session.id}/sick-leave",
            cookies={"access_token": token},
        )
        assert resp.status_code == 200
        assert "Sick Leave" in resp.json()["session_status"]

    def test_non_owner_can_mark_weather_cancelled(self, client, db_session):
        """Non-owner tutor should be able to mark weather cancelled on another tutor's session."""
        session, token = _seed_session_with_actor(db_session)
        resp = client.patch(
            f"/api/sessions/{session.id}/weather-cancelled",
            cookies={"access_token": token},
        )
        assert resp.status_code == 200
        assert "Weather Cancelled" in resp.json()["session_status"]

    def test_non_owner_can_undo(self, client, db_session):
        """Non-owner tutor should be able to undo status on another tutor's session."""
        session, token = _seed_session_with_actor(db_session)
        # First set a previous status so undo has something to revert
        session.previous_session_status = "Scheduled"
        session.session_status = "Rescheduled - Pending Make-up"
        db_session.commit()

        resp = client.patch(
            f"/api/sessions/{session.id}/undo",
            cookies={"access_token": token},
        )
        assert resp.status_code == 200
        assert resp.json()["session_status"] == "Scheduled"

    def test_redo_requires_matching_undo_and_rejects_replay(self, client, db_session):
        session, token = _seed_session_with_actor(db_session)
        url = f"/api/sessions/{session.id}"
        cookies = {"access_token": token}
        assert client.patch(f"{url}/sick-leave", cookies=cookies).status_code == 200
        undone = client.patch(f"{url}/undo", cookies=cookies).json()
        params = {"status": undone["undone_from_status"]}
        body = {"redo_token": undone["redo_token"]}
        redo = f"{url}/redo"
        assert client.patch(redo, params=params, cookies=cookies).status_code == 409
        assert client.patch(redo, params={"status": "Attended"}, json=body, cookies=cookies).status_code == 409
        restored = client.patch(redo, params=params, json=body, cookies=cookies)
        assert restored.status_code == 200, restored.text
        assert restored.json()["session_status"] == "Sick Leave - Pending Make-up"
        assert client.patch(redo, params=params, json=body, cookies=cookies).status_code == 409

    def test_non_owner_cannot_mark_attended(self, client, db_session):
        """Non-owner tutor should NOT be able to mark attended on another tutor's session."""
        session, token = _seed_session_with_actor(db_session)
        resp = client.patch(
            f"/api/sessions/{session.id}/attended",
            cookies={"access_token": token},
        )
        assert resp.status_code == 403

    def test_non_owner_cannot_mark_no_show(self, client, db_session):
        """Non-owner tutor should NOT be able to mark no-show on another tutor's session."""
        session, token = _seed_session_with_actor(db_session)
        resp = client.patch(
            f"/api/sessions/{session.id}/no-show",
            cookies={"access_token": token},
        )
        assert resp.status_code == 403

    def test_non_owner_can_cancel_makeup(self, client, db_session):
        """Non-owner tutor should be able to cancel a makeup on another tutor's session."""
        session, token = _seed_session_with_actor(db_session)
        # Set up original session as rescheduled with makeup booked
        session.previous_session_status = "Scheduled"
        session.session_status = "Rescheduled - Make-up Booked"
        db_session.commit()
        db_session.refresh(session)

        # Create makeup session linked to original
        makeup = SessionLog(
            enrollment_id=session.enrollment_id, student_id=session.student_id,
            tutor_id=session.tutor_id, session_date=date.today(),
            time_slot="16:00-17:00", location="Main Center",
            session_status="Make-up Class", make_up_for_id=session.id,
        )
        db_session.add(makeup)
        db_session.commit()
        db_session.refresh(makeup)

        # Link original to makeup
        session.rescheduled_to_id = makeup.id
        db_session.commit()

        resp = client.delete(
            f"/api/sessions/{makeup.id}/cancel-makeup",
            cookies={"access_token": token},
        )
        assert resp.status_code == 200
        assert "Pending Make-up" in resp.json()["session_status"]


class TestNonOwnerLessonNumberEdit:
    """
    Lesson-number-only PATCHes are exempt from the ownership check so any
    tutor can fix lesson numbers while helping schedule make-up classes.
    Every other field on the general PATCH stays owner-or-admin-only.
    """

    def test_non_owner_can_set_lesson_number(self, client, db_session):
        session, token = _seed_session_with_actor(db_session)
        resp = client.patch(
            f"/api/sessions/{session.id}",
            json={"lesson_number": 4},
            cookies={"access_token": token},
        )
        assert resp.status_code == 200
        db_session.refresh(session)
        assert session.lesson_number == 4

    def test_non_owner_can_clear_lesson_number(self, client, db_session):
        session, token = _seed_session_with_actor(db_session)
        session.lesson_number = 4
        db_session.commit()
        resp = client.patch(
            f"/api/sessions/{session.id}",
            json={"clear_lesson_number": True},
            cookies={"access_token": token},
        )
        assert resp.status_code == 200
        db_session.refresh(session)
        assert session.lesson_number is None

    def test_non_owner_can_force_past_duplicate_guard(self, client, db_session):
        """The confirm-retry flow sends force_lesson_duplicate alongside
        lesson_number; the flag must not void the exemption, and the 409
        guard itself must still fire for non-owners first."""
        session, token = _seed_session_with_actor(db_session)
        # Make the seeded session summer-linked and give the student a
        # sibling summer session already holding lesson 1.
        session.summer_session_id = 1
        session.lesson_number = 2
        sibling = SessionLog(
            enrollment_id=session.enrollment_id, student_id=session.student_id,
            tutor_id=session.tutor_id, session_date=session.session_date + timedelta(days=7),
            time_slot="15:00-16:00", location="Main Center",
            session_status="Scheduled", summer_session_id=2, lesson_number=1,
        )
        db_session.add(sibling)
        db_session.commit()

        resp = client.patch(
            f"/api/sessions/{session.id}",
            json={"lesson_number": 1},
            cookies={"access_token": token},
        )
        assert resp.status_code == 409
        assert resp.json()["detail"]["error"] == "DUPLICATE_LESSON_NUMBER"

        resp = client.patch(
            f"/api/sessions/{session.id}",
            json={"lesson_number": 1, "force_lesson_duplicate": True},
            cookies={"access_token": token},
        )
        assert resp.status_code == 200
        db_session.refresh(session)
        assert session.lesson_number == 1

    def test_non_owner_still_blocked_on_other_fields(self, client, db_session):
        session, token = _seed_session_with_actor(db_session)
        resp = client.patch(
            f"/api/sessions/{session.id}",
            json={"notes": "not my session"},
            cookies={"access_token": token},
        )
        assert resp.status_code == 403

    def test_non_owner_blocked_when_lesson_number_mixed_with_other_fields(self, client, db_session):
        """Bundling another field with lesson_number must not slip past the
        ownership check."""
        session, token = _seed_session_with_actor(db_session)
        resp = client.patch(
            f"/api/sessions/{session.id}",
            json={"lesson_number": 4, "session_status": "Attended"},
            cookies={"access_token": token},
        )
        assert resp.status_code == 403
        db_session.refresh(session)
        assert session.lesson_number is None
        assert session.session_status == "Scheduled"


# ============================================================================
# Read-Only Role Restriction Tests (Integration)
# ============================================================================

class TestReadOnlyRoleRestrictions:
    """
    Spot-checks that read-only roles (Guest, Supervisor) are rejected on
    representative session mutation endpoints via reject_read_only dependency.
    """

    def test_guest_cannot_reschedule(self, client, db_session):
        """Guest role should not be able to reschedule sessions."""
        session, token = _seed_session_with_actor(db_session, "Guest")
        resp = client.patch(
            f"/api/sessions/{session.id}/reschedule",
            cookies={"access_token": token},
        )
        assert resp.status_code == 403

    def test_supervisor_cannot_reschedule(self, client, db_session):
        """Supervisor role should not be able to reschedule sessions."""
        session, token = _seed_session_with_actor(db_session, "Supervisor")
        resp = client.patch(
            f"/api/sessions/{session.id}/reschedule",
            cookies={"access_token": token},
        )
        assert resp.status_code == 403

    def test_guest_cannot_mark_attended(self, client, db_session):
        """Guest role should not be able to mark sessions attended."""
        session, token = _seed_session_with_actor(db_session, "Guest")
        resp = client.patch(
            f"/api/sessions/{session.id}/attended",
            cookies={"access_token": token},
        )
        assert resp.status_code == 403

    def test_supervisor_cannot_mark_attended(self, client, db_session):
        """Supervisor role should not be able to mark sessions attended."""
        session, token = _seed_session_with_actor(db_session, "Supervisor")
        resp = client.patch(
            f"/api/sessions/{session.id}/attended",
            cookies={"access_token": token},
        )
        assert resp.status_code == 403


class TestPatchLessonNumber:
    """PATCH /sessions/{id} supports updating lesson_number."""

    def test_patch_sets_lesson_number(self, client, db_session):
        session, token = _seed_session_with_actor(db_session, "Admin")
        assert session.lesson_number is None

        resp = client.patch(
            f"/api/sessions/{session.id}",
            json={"lesson_number": 3},
            cookies={"access_token": token},
        )
        assert resp.status_code == 200
        assert resp.json()["lesson_number"] == 3

        db_session.refresh(session)
        assert session.lesson_number == 3

    def test_patch_rejects_zero_lesson_number(self, client, db_session):
        session, token = _seed_session_with_actor(db_session, "Admin")
        resp = client.patch(
            f"/api/sessions/{session.id}",
            json={"lesson_number": 0},
            cookies={"access_token": token},
        )
        assert resp.status_code == 422


class TestLessonNumberDuplicateGuard:
    """
    Guard A (2026-04-17): when a summer session_log.lesson_number is edited
    to a value the same student already uses on another active summer
    session, return 409 so the admin can explicitly opt in. Without the
    guard, the students table silently drops the duplicate (see
    get_student_lessons) and the extra session becomes invisible.
    """

    def _seed_two_summer_sessions(self, db_session):
        owner = Tutor(
            user_email="owner-dup@test.com", tutor_name="Owner",
            role="Tutor", default_location="MSA",
        )
        admin = Tutor(
            user_email="admin-dup@test.com", tutor_name="Admin",
            role="Admin", default_location="MSA",
        )
        student = Student(
            school_student_id="DUP1", student_name="Dup Student",
            grade="F1", phone="0", school="S",
        )
        db_session.add_all([owner, admin, student])
        db_session.commit()

        enrollment = Enrollment(
            student_id=student.id, tutor_id=owner.id,
            assigned_day="Monday", assigned_time="15:00-16:00",
            location="MSA", lessons_paid=10,
            payment_date=date.today(), first_lesson_date=date.today(),
            payment_status="Paid", enrollment_type="Regular",
        )
        db_session.add(enrollment)
        db_session.commit()

        # Two summer-linked sessions for the same student. The guard keys
        # off summer_session_id being non-null, so any positive integer is
        # enough for the test — we're exercising the guard, not the bridge.
        s1 = SessionLog(
            enrollment_id=enrollment.id, student_id=student.id,
            tutor_id=owner.id, session_date=date.today(),
            time_slot="15:00-16:00", location="MSA",
            session_status="Scheduled",
            summer_session_id=1, lesson_number=1,
        )
        s2 = SessionLog(
            enrollment_id=enrollment.id, student_id=student.id,
            tutor_id=owner.id, session_date=date.today() + timedelta(days=7),
            time_slot="15:00-16:00", location="MSA",
            session_status="Scheduled",
            summer_session_id=2, lesson_number=2,
        )
        db_session.add_all([s1, s2])
        db_session.commit()
        db_session.refresh(s1)
        db_session.refresh(s2)
        token = make_auth_token(admin.id)
        return s1, s2, token

    def test_409_on_duplicate_without_force(self, client, db_session):
        s1, s2, token = self._seed_two_summer_sessions(db_session)
        # Try to edit s2 → lesson_number=1, which collides with s1.
        resp = client.patch(
            f"/api/sessions/{s2.id}",
            json={"lesson_number": 1},
            cookies={"access_token": token},
        )
        assert resp.status_code == 409
        detail = resp.json()["detail"]
        assert detail["error"] == "DUPLICATE_LESSON_NUMBER"
        # Nothing committed.
        db_session.refresh(s2)
        assert s2.lesson_number == 2

    def test_force_flag_overrides(self, client, db_session):
        s1, s2, token = self._seed_two_summer_sessions(db_session)
        resp = client.patch(
            f"/api/sessions/{s2.id}",
            json={"lesson_number": 1, "force_lesson_duplicate": True},
            cookies={"access_token": token},
        )
        assert resp.status_code == 200
        db_session.refresh(s2)
        assert s2.lesson_number == 1

    def test_no_guard_for_non_summer_sessions(self, client, db_session):
        """Guard only fires for summer-linked rows (summer_session_id set).
        Non-summer sessions use lesson_number less consistently, and the
        duplicate-drop bug doesn't manifest there."""
        s1, s2, token = self._seed_two_summer_sessions(db_session)
        # Strip summer linkage from s2 so it's a plain non-summer row.
        s2.summer_session_id = None
        db_session.commit()
        resp = client.patch(
            f"/api/sessions/{s2.id}",
            json={"lesson_number": 1},
            cookies={"access_token": token},
        )
        assert resp.status_code == 200

    def test_no_guard_when_value_unchanged(self, client, db_session):
        s1, s2, token = self._seed_two_summer_sessions(db_session)
        # Setting s1.lesson_number=1 (its current value) shouldn't trip the guard.
        resp = client.patch(
            f"/api/sessions/{s1.id}",
            json={"lesson_number": 1},
            cookies={"access_token": token},
        )
        assert resp.status_code == 200


def test_session_list_orders_same_day_times_before_paginating(
    client, db_session, sample_enrollment, sample_tutor
):
    rows = []
    for day, time, status in [
        (date(2026, 12, 8), "15:00 - 16:30", "Attended"),
        (date(2026, 12, 8), "16:45 - 18:15", "Attended (Make-up)"),
        (date(2026, 12, 8), "16:45 - 18:15", "Cancelled"),
        (date(2026, 12, 15), "15:00 - 16:30", "Scheduled"),
    ]:
        row = SessionLog(
            enrollment_id=sample_enrollment.id,
            student_id=sample_enrollment.student_id,
            tutor_id=sample_tutor.id,
            session_date=day,
            time_slot=time,
            location="Main Center",
            session_status=status,
            financial_status="Paid",
        )
        db_session.add(row)
        db_session.flush()
        rows.append(row.id)
    db_session.commit()
    cookies = {"access_token": make_auth_token(sample_tutor.id)}
    for scope in [
        {"student_id": sample_enrollment.student_id},
        {"enrollment_id": sample_enrollment.id},
    ]:
        response = client.get("/api/sessions", params=scope, cookies=cookies)
        assert response.status_code == 200
        assert [row["id"] for row in response.json()] == list(reversed(rows))
        page = client.get(
            "/api/sessions", params={**scope, "limit": 2, "offset": 1}, cookies=cookies
        )
        assert page.status_code == 200
        assert [row["id"] for row in page.json()] == [rows[2], rows[1]]
