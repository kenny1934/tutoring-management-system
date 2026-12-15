"""
Students API endpoints.
Provides CRUD access to student data.
"""
import re
from datetime import date, timezone
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy.orm import Session, joinedload
from sqlalchemy import func, select, or_, cast, Integer
from typing import List, Optional
from database import get_db
from billing.guards import billing_metadata, annotate_billing_response
from models import Student, Enrollment, Tutor, StudentCoupon
from schemas import StudentResponse, StudentDetailResponse, StudentUpdate, StudentCreate, StudentCouponResponse, HandoverProspectInfo
from auth.dependencies import require_admin_write, get_current_user, is_office_ip, get_effective_role, ADMIN_WRITE_ROLES
from utils.name_matching import NAME_CANDIDATE_THRESHOLD, name_similarity
from utils.query_helpers import get_handover_prospect
from routers.enrollments import get_active_enrollment_objects, enrollment_registration_fee

router = APIRouter()


def _get_next_student_id(db: Session, location: str) -> str:
    """Get the next available school_student_id for a location."""
    ids = db.query(Student.school_student_id).filter(
        Student.home_location == location,
        Student.school_student_id.isnot(None)
    ).all()
    max_id = 1000
    for (sid,) in ids:
        if sid and sid.isdigit():
            max_id = max(max_id, int(sid))
    return str(max_id + 1)


@router.get("/students/schools", response_model=List[str])
def get_unique_schools(response: Response, db: Session = Depends(get_db)):
    """Get list of all unique school names for autocomplete."""
    response.headers["Cache-Control"] = "private, max-age=300"
    schools = db.query(Student.school).filter(Student.school.isnot(None)).distinct().limit(200).all()
    return sorted([s[0] for s in schools if s[0]])


@router.get("/students/school-info/{school_name}")
def get_school_info(
    school_name: str,
    db: Session = Depends(get_db)
):
    """Get common lang_stream for a school based on existing students."""
    result = db.query(
        Student.lang_stream,
        func.count(Student.id).label('count')
    ).filter(
        Student.school == school_name,
        Student.lang_stream.isnot(None)
    ).group_by(
        Student.lang_stream
    ).order_by(
        func.count(Student.id).desc()
    ).first()

    return {"lang_stream": result[0] if result else None}


@router.get("/students/next-id/{location}")
def get_next_student_id(
    location: str,
    db: Session = Depends(get_db)
):
    """Get the next available school_student_id for a location."""
    return {"next_id": _get_next_student_id(db, location)}


def students_at(db: Session, location: str) -> list[Student]:
    """Every student whose home branch is this one.

    For callers checking a whole list of applications against the same branch.
    The fuzzy pass below reads all of them anyway, so loading the branch once
    and handing it back turns one sweep per application into one sweep."""
    return db.query(Student).filter(
        Student.home_location == location,
        Student.student_name.isnot(None),
    ).all()


def find_duplicate_students(
    db: Session,
    student_name: str,
    location: str,
    phone: Optional[str],
    pool: Optional[list[Student]] = None,
) -> list[dict]:
    """Find potential duplicate students at a location by name and/or phone.

    Returns one row per candidate with a merged match_reason. Signals:
    exact name, fuzzy name (rapidfuzz), and phone. A candidate that matches
    exact name AND phone is strongest confidence — the
    admin_suggest_student_links auto-link path keys on that exact reason
    string, so fuzzy hits always stay in the suggestion bucket.

    Pass `pool` (from students_at) when checking many names against one branch:
    the same three signals are then read out of that list instead of out of
    three queries each time. Names are compared stripped, because MySQL ignores
    trailing spaces in a comparison and a fair few stored names carry one.
    """
    # id -> (Student, set of signals, fuzzy score if any)
    candidates: dict[int, tuple[Student, set[str], int]] = {}

    def add_signal(s: Student, signal: str, score: int = 0) -> None:
        existing = candidates.get(s.id)
        if existing:
            _, signals, prev_score = existing
            signals.add(signal)
            candidates[s.id] = (s, signals, max(prev_score, score))
        else:
            candidates[s.id] = (s, {signal}, score)

    # Signal 1: exact name match at same location (case-insensitive)
    if pool is None:
        name_matches = db.query(Student).filter(
            Student.student_name.ilike(student_name),
            Student.home_location == location
        ).limit(3).all()
    else:
        wanted = (student_name or "").strip().casefold()
        name_matches = [
            s for s in pool if (s.student_name or "").strip().casefold() == wanted
        ][:3] if wanted else []
    for s in name_matches:
        add_signal(s, "name")

    # Signal 2: phone match at same location (if provided and has at least 8 digits)
    if phone and len(phone) >= 8:
        if pool is None:
            phone_matches = db.query(Student).filter(
                or_(
                    Student.phone == phone,
                    func.json_search(Student.contacts, 'one', phone, None, '$[*].phone').isnot(None)
                ),
                Student.home_location == location
            ).limit(3).all()
        else:
            phone_matches = [
                s for s in pool
                if s.phone == phone
                or any(
                    isinstance(c, dict) and c.get("phone") == phone
                    for c in (s.contacts or [])
                )
            ][:3]
        for s in phone_matches:
            add_signal(s, "phone")

    # Signal 3: fuzzy name match at same location. Broader sweep catches
    # Romanized word-order flips and typos that exact ilike misses.
    if student_name:
        location_students = pool if pool is not None else students_at(db, location)
        fuzzy_hits = []
        for s in location_students:
            if s.id in candidates and "name" in candidates[s.id][1]:
                continue  # exact-name already covers this row
            score = name_similarity(student_name, s.student_name)
            if score >= NAME_CANDIDATE_THRESHOLD:
                fuzzy_hits.append((score, s))
        fuzzy_hits.sort(key=lambda ss: ss[0], reverse=True)
        for score, s in fuzzy_hits[:3]:
            add_signal(s, "fuzzy_name", score)

    def format_reason(signals: set[str]) -> str:
        has_name = "name" in signals
        has_fuzzy = "fuzzy_name" in signals
        has_phone = "phone" in signals
        if has_name and has_phone:
            return "Same name and phone at this location"
        if has_fuzzy and has_phone:
            return "Similar name and phone at this location"
        if has_name:
            return "Same name at this location"
        if has_fuzzy:
            return "Similar name at this location"
        return "Same phone number at this location"

    def reason_rank(reason: str) -> int:
        return {
            "Same name and phone at this location": 0,
            "Similar name and phone at this location": 1,
            "Same name at this location": 2,
            "Similar name at this location": 3,
            "Same phone number at this location": 4,
        }.get(reason, 5)

    duplicates = [
        {
            "id": s.id,
            "student_name": s.student_name,
            "school_student_id": s.school_student_id,
            "school": s.school,
            "grade": s.grade,
            "home_location": s.home_location,
            "lang_stream": s.lang_stream,
            "match_reason": format_reason(signals),
        }
        for s, signals, _ in candidates.values()
    ]
    duplicates.sort(key=lambda d: reason_rank(d["match_reason"]))
    return duplicates


@router.get("/students/check-duplicates")
def check_duplicates(
    student_name: str = Query(..., description="Student name to check"),
    location: str = Query(..., description="Home location"),
    phone: Optional[str] = Query(None, description="Phone number to check"),
    db: Session = Depends(get_db)
):
    """Check for potential duplicate students at the same location."""
    return {"duplicates": find_duplicate_students(db, student_name, location, phone)}


@router.get("/students", response_model=List[StudentResponse])
def get_students(
    request: Request,
    search: Optional[str] = Query(None, description="Search by student name or ID"),
    grade: Optional[str] = Query(None, description="Filter by grade"),
    school: Optional[str] = Query(None, description="Filter by school"),
    location: Optional[str] = Query(None, description="Filter by home location"),
    academic_stream: Optional[str] = Query(None, description="Filter by academic stream (Science/Arts)"),
    lang_stream: Optional[str] = Query(None, description="Filter by language stream (e.g. 'C' or 'E')"),
    tutor_id: Optional[int] = Query(None, description="Filter to students whose latest active Regular enrollment is with this tutor (matches dashboard charts)"),
    sort_by: Optional[str] = Query(None, description="Sort field: id, name, school, grade"),
    sort_order: Optional[str] = Query("desc", description="Sort order: asc or desc"),
    limit: int = Query(100, ge=1, le=500, description="Maximum number of results"),
    offset: int = Query(0, ge=0, description="Number of results to skip"),
    current_user: Tutor = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Get list of all students with optional filters.

    - **search**: Search by student name or school_student_id
    - **grade**: Filter by grade (e.g., 'P6', 'F1', 'F2')
    - **school**: Filter by school name
    - **location**: Filter by home location (student.home_location)
    - **academic_stream**: Filter by academic stream for F4-F6 students
    - **tutor_id**: Filter to students whose *latest active Regular* enrollment
      is with this tutor — same active-enrollment logic as
      `/enrollments/active`, intersected with the tutor. When `location` is
      also supplied with `tutor_id`, location is matched against the
      *enrollment* location (mirrors the dashboard's `useAllStudents` data
      source) rather than `student.home_location`, so chart click-throughs
      land on the same set the chart was visualizing.
    - **sort_by**: Sort field (id, name, school, grade)
    - **sort_order**: Sort order (asc or desc, default desc)
    - **limit**: Maximum number of results (default 100, max 500)
    - **offset**: Pagination offset (default 0)
    """
    # Create subquery to count enrollments efficiently
    enrollment_count_subq = (
        select(
            Enrollment.student_id,
            func.count(Enrollment.id).label("enrollment_count")
        )
        .group_by(Enrollment.student_id)
        .subquery()
    )

    # Main query with left join to get enrollment counts
    query = (
        db.query(
            Student,
            func.coalesce(enrollment_count_subq.c.enrollment_count, 0).label("enrollment_count")
        )
        .outerjoin(enrollment_count_subq, Student.id == enrollment_count_subq.c.student_id)
    )

    # Get effective role (respects Super Admin impersonation)
    effective_role = get_effective_role(request, current_user)

    # Check if user can see/search phone numbers (admins always, tutors only from office IP)
    can_see_phone = (
        effective_role in ADMIN_WRITE_ROLES or
        is_office_ip(request, db)
    )

    # Apply filters
    if search:
        # Base search fields
        search_conditions = [
            Student.student_name.ilike(f"%{search}%"),
            Student.school_student_id.ilike(f"%{search}%")
        ]
        # Add phone search if user has permission
        if can_see_phone:
            search_conditions.append(Student.phone.ilike(f"%{search}%"))
            # Also search across all contacts in JSON column
            search_conditions.append(
                func.json_search(Student.contacts, 'one', f'%{search}%', None, '$[*].phone').isnot(None)
            )
        query = query.filter(or_(*search_conditions))

    if grade:
        query = query.filter(Student.grade == grade)

    if school:
        query = query.filter(Student.school == school)

    # When tutor_id is set, location scopes the *enrollment* location via
    # the active-enrollment helper (mirrors useAllStudents(selectedLocation))
    # — skip the student.home_location filter so the result matches the
    # dashboard chart exactly. Without tutor_id, location keeps its existing
    # home_location semantics.
    if location and tutor_id is None:
        query = query.filter(Student.home_location == location)

    if academic_stream:
        query = query.filter(Student.academic_stream == academic_stream)

    if lang_stream:
        query = query.filter(Student.lang_stream == lang_stream)

    if tutor_id is not None:
        active, _, _ = get_active_enrollment_objects(db, location=location)
        matching_ids = {e.student_id for e in active if e.tutor_id == tutor_id}
        if not matching_ids:
            return []
        query = query.filter(Student.id.in_(matching_ids))

    # Apply sorting
    sort_columns = {
        "id": Student.id,
        "name": Student.student_name,
        "school": Student.school,
        "grade": Student.grade,
    }
    sort_column = sort_columns.get(sort_by, Student.id)
    if sort_order == "asc":
        query = query.order_by(sort_column.asc())
    else:
        query = query.order_by(sort_column.desc())

    # Apply pagination
    students_with_counts = query.offset(offset).limit(limit).all()

    # Build response with enrollment counts (now fetched in a single query)
    result = []
    for student, enrollment_count in students_with_counts:
        student_data = StudentResponse.model_validate(student)
        student_data.enrollment_count = enrollment_count
        # Redact phone if not allowed
        if not can_see_phone:
            student_data.phone = None
            student_data.contacts = None
        result.append(student_data)

    return result


@router.get("/students/{student_id}", response_model=StudentDetailResponse)
def get_student_detail(
    request: Request,
    student_id: int,
    current_user: Tutor = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Get detailed information for a specific student, including enrollment history.

    - **student_id**: The student's database ID
    """
    student = db.query(Student).options(
        joinedload(Student.enrollments).joinedload(Enrollment.tutor)
    ).filter(Student.id == student_id).first()

    if not student:
        raise HTTPException(status_code=404, detail=f"Student with ID {student_id} not found")

    billing_metadata(db, student.enrollments)

    # Build response with enrollment details including tutor names
    response = StudentDetailResponse.model_validate(student)
    for i, enrollment in enumerate(student.enrollments):
        response.enrollments[i].tutor_name = enrollment.tutor.tutor_name if enrollment.tutor else None
        # These rows feed the enrollment detail popover, whose new-student
        # badge only claims the materials fee when it was actually charged.
        response.enrollments[i].registration_fee = enrollment_registration_fee(enrollment, db)

    annotate_billing_response(db, response.enrollments)

    prospect = get_handover_prospect(db, student_id)
    if prospect:
        response.handover_prospect = HandoverProspectInfo.model_validate(prospect)

    # Get effective role (respects Super Admin impersonation)
    effective_role = get_effective_role(request, current_user)

    # Redact phone if tutor is not accessing from office IP
    can_see_phone = (
        effective_role in ADMIN_WRITE_ROLES or
        is_office_ip(request, db)
    )
    if not can_see_phone:
        response.phone = None
        response.contacts = None

    return response


@router.get("/students/{student_id}/coupon", response_model=StudentCouponResponse)
def get_student_coupon(
    student_id: int,
    current_user: Tutor = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Check if a student has available discount coupons.

    Returns coupon availability and value for enrollment discount auto-selection.
    """
    from billing import coupon_accounting, kms_stock
    if kms_stock.storage_enabled():
        balance = coupon_accounting.balance_for_student(db, student_id)
        # This legacy form accepts a single ordinary discount. Never suggest
        # the staff voucher or fall back to the old spreadsheet on a hold.
        ordinary = [g for g in balance.groups if g.kind == 'ordinary' and g.value in (200, 300)
                    and g.usable_count > 0 and balance.usable_count]
        first = min(ordinary, key=lambda g: (g.expires_on, g.value), default=None)
        return StudentCouponResponse(has_coupon=bool(first), synced=balance.kms_active_count is not None,
            available=sum(g.usable_count for g in ordinary) if balance.usable_count is not None else None,
            value=first.value if first else None)

    coupon = db.query(StudentCoupon).filter(StudentCoupon.student_id == student_id).first()
    if coupon is None:
        return StudentCouponResponse(has_coupon=False)

    source_location, source_list_date = _parse_termination_list_name(coupon.sync_source_file)
    # The sync writes this time with MySQL's NOW(), which is UTC on Cloud SQL,
    # unlike the Hong Kong times stored elsewhere. Labelling it as UTC lets the
    # page show the right day for a sync run in the early morning.
    last_synced_at = coupon.last_synced_at
    if last_synced_at is not None:
        last_synced_at = last_synced_at.replace(tzinfo=timezone.utc)
    sync_details = dict(
        last_synced_at=last_synced_at,
        synced=True,
        source_location=source_location,
        source_list_date=source_list_date,
    )
    if coupon.available_coupons and coupon.available_coupons > 0:
        return StudentCouponResponse(
            has_coupon=True,
            available=coupon.available_coupons,
            value=coupon.coupon_value,
            **sync_details,
        )
    return StudentCouponResponse(has_coupon=False, **sync_details)


# The company system names its exports like
# "TerminationList_MSA_2026-12-01_20260930114218.xls", where the date is the
# month the list covers and the trailing digits are when it was exported.
_TERMINATION_LIST_NAME = re.compile(r"TerminationList_([A-Z]+)_(\d{4}-\d{2}-\d{2})_")


def _parse_termination_list_name(filename: Optional[str]) -> tuple[Optional[str], Optional[date]]:
    """Read the branch and list date out of an imported termination list's filename."""
    match = _TERMINATION_LIST_NAME.search(filename or "")
    if not match:
        return None, None
    try:
        return match.group(1), date.fromisoformat(match.group(2))
    except ValueError:
        return None, None


@router.patch("/students/{student_id}", response_model=StudentResponse)
async def update_student(
    student_id: int,
    student_update: StudentUpdate,
    admin: Tutor = Depends(require_admin_write),
    db: Session = Depends(get_db)
):
    """Update a student's information. Admin only."""
    student = db.query(Student).filter(Student.id == student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail=f"Student {student_id} not found")

    update_data = student_update.model_dump(exclude_unset=True)

    # Sync phone <-> contacts
    if 'contacts' in update_data:
        contacts = update_data['contacts']
        # Convert StudentContact models to dicts for JSON storage
        if contacts:
            update_data['contacts'] = [c if isinstance(c, dict) else c for c in contacts]
            update_data['phone'] = contacts[0]['phone'] if contacts[0].get('phone') else None
        else:
            update_data['phone'] = None

    for field, value in update_data.items():
        setattr(student, field, value)

    db.commit()
    db.refresh(student)
    return student


@router.post("/students", response_model=StudentResponse)
async def create_student(
    student_data: StudentCreate,
    admin: Tutor = Depends(require_admin_write),
    db: Session = Depends(get_db)
):
    """Create a new student. Admin only."""
    data = student_data.model_dump()

    # Sync phone <-> contacts
    if data.get('contacts'):
        data['phone'] = data['contacts'][0]['phone'] if data['contacts'][0].get('phone') else None
    elif data.get('phone') and not data.get('contacts'):
        data['contacts'] = [{'phone': data['phone'], 'label': ''}]

    # Auto-generate school_student_id if not provided and location is set
    if not data.get("school_student_id") and data.get("home_location"):
        data["school_student_id"] = _get_next_student_id(db, data["home_location"])

    new_student = Student(**data)
    db.add(new_student)
    db.commit()
    db.refresh(new_student)
    return new_student
