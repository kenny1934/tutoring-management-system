"""What staff actually reach, as opposed to what the browser fetched.

The School Progress panel is the reason this exists. Its suggestions load when
a tutor hovers the exercise button, so the request count in the server logs
measured how often the page guessed somebody might open the modal, not how
often anybody read the result. The only thing that reached the database was
the handful of confirmations somebody tapped, which made "has anyone used this
since we launched it" a question about log archaeology rather than a query.

This endpoint takes the moments in between: a panel that rendered, a question
that was put to somebody, a section somebody opened. Every key is checked
against ALLOWED_EVENT_KEYS below, so the table only holds events we chose to
keep, and a page cannot invent its own. Events are advisory. Losing one to a
race costs a row in a report and nothing else, so nothing here is allowed to
fail a request the tutor is waiting on.
"""
import logging
from collections import Counter, defaultdict
from datetime import date, timedelta
from typing import Any, Dict, List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import case, func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from auth.dependencies import get_current_user, get_effective_role, require_admin_view
from constants import SessionStatus, today_hk
from database import get_db
from models import FeatureEvent, HomeworkCompletion, LessonInk, SessionExercise, SessionLog, Student, Tutor
from utils.employment import has_departed, still_here_clause

logger = logging.getLogger(__name__)
router = APIRouter()


# Every key the app is allowed to record, with what it means. Adding a key is
# a deliberate act: it should name a moment somebody would later want counted.
SEARCH_EVENT_KEYS = frozenset({
    "search.open.sidebar", "search.open.mobile", "search.open.keyboard", "search.open.return",
    "search.dismissed",
    "search.results.records.empty", "search.results.records.matched",
    "search.results.courseware.empty", "search.results.courseware.matched",
    "search.select.student", "search.select.session", "search.select.enrollment",
    "search.select.exam", "search.select.courseware", "search.select.page",
    "search.select.action", "search.select.recent", "search.select.suggestion",
    "search.select.utility", "search.select.help",
})

TEACHING_ROLES = ("Tutor", "Admin", "Super Admin")
DAILY = "staff.active"
ACTIVITY_KEYS = frozenset({
    DAILY, "lesson.open", "courseware.preview", "courseware.assign",
    "student.profile", "report.generated", "school_progress.worksheet", "school_progress.confirmed",
})
CATEGORY_KEYS = SEARCH_EVENT_KEYS | ACTIVITY_KEYS


def teaching_roster(today):
    return select(Tutor.id).where(
        Tutor.is_active_tutor.is_(True), Tutor.role.in_(TEACHING_ROLES), still_here_clause(today),
    )


ALLOWED_EVENT_KEYS = CATEGORY_KEYS | frozenset({
    # The School Progress strip rendered inside the exercise modal. Deduped to
    # once per tutor per session per day, so this counts sessions where the
    # panel was in front of somebody, not renders.
    "school_progress.shown",
    # The tutor opened the section to read the suggested topics and files.
    "school_progress.expanded",
    # A question was put to the tutor on the collapsed strip. The suffix is
    # why it was worth asking, which is what the daily limit is spent on:
    #   blind    nothing at all is known about this school week
    #   split    two classes at this school are reported on different topics
    #   stale    the last answer is old enough that the school may have moved
    #   routine  the ordinary case, evidence exists but no human has confirmed
    "school_progress.asked.blind",
    "school_progress.asked.split",
    "school_progress.asked.stale",
    "school_progress.asked.routine",
    # The tutor answered "Not sure". Worth as much as a yes for knowing the
    # question was read, and it is the only answer that writes nothing else.
    "school_progress.answered_unsure",
})

MAX_EVENTS_PER_CALL = 20


class EventIn(BaseModel):
    event_key: str = Field(..., max_length=64)
    entity_type: Optional[str] = Field(None, max_length=32)
    entity_id: Optional[int] = None
    context: Optional[Dict[str, Any]] = None
    # Set when the event should count once rather than every time it is sent.
    # The tutor and the day are added server-side, so two people can send the
    # same key without colliding, nobody can suppress somebody else's event,
    # and "once per day" means the office's day rather than whatever the
    # browser's clock believes.
    dedupe_key: Optional[str] = Field(None, max_length=120)


class EventBatch(BaseModel):
    events: List[EventIn] = Field(..., min_length=1, max_length=MAX_EVENTS_PER_CALL)


@router.post("/events")
def record_events(
    body: EventBatch,
    request: Request,
    user: Tutor = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Record a batch of interface events for the signed-in member of staff.

    An unknown key fails the whole batch rather than being dropped quietly,
    because the only caller is our own frontend and a typo there should be
    loud in development instead of silently producing an empty report weeks
    later.
    """
    unknown = sorted({e.event_key for e in body.events} - ALLOWED_EVENT_KEYS)
    if unknown:
        raise HTTPException(
            status_code=400, detail=f"Unknown event key(s): {', '.join(unknown)}")

    for event in body.events:
        if event.event_key in CATEGORY_KEYS:
            metadata = (event.entity_type, event.entity_id, event.context, event.dedupe_key)
            if any(value is not None for value in metadata):
                raise HTTPException(status_code=400, detail="Usage events accept only an event key")

    day = today_hk()
    teaching = (user.is_active_tutor and user.role in TEACHING_ROLES
                and not has_departed(user, day) and get_effective_role(request, user) == user.role)
    # Existing School Progress events also control the prompt budget.
    # Preserve those even when the viewer is outside the reporting roster.
    keyed = []
    for event in body.events:
        if not teaching and event.event_key in CATEGORY_KEYS:
            continue
        token = DAILY if event.event_key == DAILY else event.dedupe_key
        keyed.append((f"{user.id}:{token}:{day.isoformat()}" if token else None, event))
    # One lookup for the whole batch. The keys are exact, so asking for all of
    # them at once costs the same round trip as asking for one, and a page
    # that sends several should not pay a query each.
    wanted = {key for key, _ in keyed if key}
    seen = set()
    if wanted:
        seen = {
            row[0] for row in db.query(FeatureEvent.dedupe_key)
            .filter(FeatureEvent.dedupe_key.in_(wanted)).all()
        }

    rows = []
    for dedupe, e in keyed:
        if dedupe:
            # Also covers a key repeated inside this batch, which would
            # otherwise be inserted twice and cost the whole batch to the
            # unique index.
            if dedupe in seen:
                continue
            seen.add(dedupe)
        rows.append(FeatureEvent(
            tutor_id=user.id,
            event_key=e.event_key,
            entity_type=e.entity_type,
            entity_id=e.entity_id,
            context=e.context,
            dedupe_key=dedupe,
            event_day=day,
        ))

    if not rows:
        return {"recorded": 0}

    try:
        db.add_all(rows)
        db.commit()
    except SQLAlchemyError:
        # Two tabs sending the same deduped event at once is the expected
        # cause, and losing the row is the correct outcome for that. Nothing
        # the tutor is doing depends on this call.
        db.rollback()
        logger.info("feature events dropped for tutor=%s", user.id, exc_info=True)
        return {"recorded": 0}

    return {"recorded": len(rows)}


# Search events first shipped during the evening of 13 December (Hong Kong).
SEARCH_START = date(2026, 12, 13)
OPEN_SOURCES = ("sidebar", "keyboard", "mobile")
OPEN_KEYS = tuple(f"search.open.{source}" for source in OPEN_SOURCES)


class SearchDay(BaseModel):
    day: date
    opens: int
    staff: int


class SearchUsage(BaseModel):
    tracking_start: date
    daily: List[SearchDay]
    staff: int
    sources: Dict[str, int]
    returns: int
    dismissed: int
    selections: Dict[str, int]
    results: Dict[str, Dict[str, int]]


@router.get("/events/search-usage", response_model=SearchUsage)
def search_usage(
    response: Response,
    days: Literal["7", "30", "90"] = Query("7"),
    user: Tutor = Depends(require_admin_view),
    db: Session = Depends(get_db),
):
    """Aggregate all centres. Events have no centre or per-opening identifier."""
    response.headers["Cache-Control"] = "private, no-store"
    today = today_hk()
    start = max(SEARCH_START, today - timedelta(days=int(days) - 1))
    day, key = FeatureEvent.event_day, FeatureEvent.event_key
    window = day.between(start, today) & FeatureEvent.tutor_id.in_(teaching_roster(today))
    counts = {name: 0 for name in SEARCH_EVENT_KEYS}
    opens = {}
    rows = db.query(day, key, func.count()).filter(
        window, key.in_(SEARCH_EVENT_KEYS)
    ).group_by(day, key)
    for event_day, name, count in rows:
        counts[name] += count
        if name in OPEN_KEYS:
            opens[event_day] = opens.get(event_day, 0) + count

    # Back navigation reopens the same search. Exclude it from adoption,
    # and count a staff account only once across the whole selected period.
    people = db.query(func.count(func.distinct(FeatureEvent.tutor_id))).filter(
        window, key.in_(OPEN_KEYS)
    )
    daily_staff = {d: n for n, d in people.add_columns(day).group_by(day)}
    dates = (start + timedelta(days=i) for i in range((today - start).days + 1))
    return SearchUsage(
        tracking_start=SEARCH_START,
        daily=[SearchDay(day=d, opens=opens.get(d, 0), staff=daily_staff.get(d, 0)) for d in dates],
        staff=people.scalar(),
        sources={source: counts[f"search.open.{source}"] for source in OPEN_SOURCES},
        returns=counts["search.open.return"],
        dismissed=counts["search.dismissed"],
        selections={name.removeprefix("search.select."): n for name, n in counts.items()
                    if name.startswith("search.select.")},
        results={area: {state: counts[f"search.results.{area}.{state}"]
                        for state in ("empty", "matched")} for area in ("records", "courseware")},
    )


class ActivityDay(BaseModel):
    day: date
    active: int
    shown: int
    expanded: int


class TeachingUsage(BaseModel):
    eligible: int
    tracking_start: Optional[date]
    school_start: Optional[date]
    daily: List[ActivityDay]
    actions: Dict[str, int]
    staff: Dict[str, int]
    sessions: Dict[str, int]


VERDICTS = ("Completed", "Partially Completed", "Not Completed")
EXERCISES = {"classwork": ("CW", "Classwork"), "homework": ("HW", "Homework")}


def lesson_measures(db):
    # One attended student-session is one opportunity, even with several
    # assignments, marked exercises or annotated pages.
    def assigned(*kinds):
        return select(SessionExercise.id).where(
            SessionExercise.session_id == SessionLog.id,
            SessionExercise.exercise_type.in_(kinds),
        ).exists()

    length = func.json_array_length if db.get_bind().dialect.name == "sqlite" else func.json_length
    return {
        **{key: assigned(*kinds) for key, kinds in EXERCISES.items()},
        "reviewed": select(HomeworkCompletion.id).where(
            HomeworkCompletion.current_session_id == SessionLog.id,
            HomeworkCompletion.completion_status.in_(VERDICTS),
        ).exists(),
        "annotated": select(LessonInk.id).where(
            LessonInk.session_id == SessionLog.id, length(LessonInk.strokes) > 0,
        ).exists(),
        "rated": func.trim(SessionLog.performance_rating) != "",
        "notes": func.trim(SessionLog.notes) != "",
    }


def attended_sessions(roster, start, end):
    return (
        SessionLog.session_date.between(start, end), SessionLog.tutor_id.in_(roster),
        SessionLog.session_status.in_((SessionStatus.ATTENDED.value, SessionStatus.ATTENDED_MAKEUP.value)),
    )


def lesson_coverage(db, roster, start, today):
    measures = lesson_measures(db)
    row = db.query(
        func.count(SessionLog.id).label("attended"),
        *(func.count(case((condition, 1))).label(name) for name, condition in measures.items()),
    ).filter(*attended_sessions(roster, start, today)).one()
    return dict(row._mapping)


@router.get("/events/teaching-usage", response_model=TeachingUsage)
def teaching_usage(
    response: Response,
    days: Literal["7", "30", "90"] = Query("7"),
    user: Tutor = Depends(require_admin_view),
    db: Session = Depends(get_db),
):
    response.headers["Cache-Control"] = "private, no-store"
    today = today_hk()
    start = today - timedelta(days=int(days) - 1)
    roster = teaching_roster(today)
    eligible = db.scalar(select(func.count()).select_from(roster.subquery()))
    day, key, actor = FeatureEvent.event_day, FeatureEvent.event_key, FeatureEvent.tutor_id
    first = dict(db.query(key, func.min(day)).filter(
        key.in_((DAILY, "school_progress.shown")), actor.in_(roster), day <= today,
    ).group_by(key).all())
    keys = (ALLOWED_EVENT_KEYS - SEARCH_EVENT_KEYS) | set(OPEN_KEYS)
    actions = {name: 0 for name in sorted(keys - set(OPEN_KEYS)) + ["search.open"]}
    people = {name: set() for name in actions}
    daily = {}
    for offset in range(int(days)):
        d = start + timedelta(days=offset)
        daily[d] = ActivityDay(day=d, active=0, shown=0, expanded=0)

    rows = db.query(day, key, actor, func.count()).filter(
        day.between(start, today), key.in_(keys), actor.in_(roster),
    ).group_by(day, key, actor)
    for d, name, tutor, count in rows:
        if name in OPEN_KEYS:
            name = "search.open"
        if name == DAILY:
            daily[d].active += 1
            count = 1
        elif name == "school_progress.shown":
            daily[d].shown += count
        elif name == "school_progress.expanded":
            daily[d].expanded += count
        actions[name] += count
        people[name].add(tutor)
    return TeachingUsage(
        eligible=eligible, tracking_start=first.get(DAILY),
        school_start=first.get("school_progress.shown"), daily=list(daily.values()), actions=actions,
        staff={name: len(ids) for name, ids in people.items()},
        sessions=lesson_coverage(db, roster, start, today),
    )


class MetricDay(BaseModel):
    day: date
    count: int
    staff: int


class StaffMember(BaseModel):
    name: str
    active_days: Optional[int] = None


class MetricDetail(BaseModel):
    total: int
    base: Optional[int] = None
    previous: Optional[int] = None
    previous_base: Optional[int] = None
    daily: List[MetricDay]
    groups: Dict[str, Dict[str, int]]
    staff: List[StaffMember]
    ratings: Dict[str, Dict[str, Dict[str, int]]] = Field(default_factory=dict)


def staff_members(db, ids, activity=None):
    # Keep the roster alphabetical even when the metric counts repeated actions.
    rows = db.query(Tutor.id, Tutor.tutor_name).filter(Tutor.id.in_(ids)).order_by(Tutor.tutor_name, Tutor.id).all()
    names = Counter(name for _, name in rows)
    return [
        StaffMember(
            name=name if names[name] == 1 else f"{name} (#{key})",
            active_days=len(activity[key]) if activity is not None else None,
        )
        for key, name in rows
    ]


def lesson_groups(db, metric, filters):
    """Additional distributions use their own units (pages, exercises, verdicts)."""
    if metric in EXERCISES:
        sizes = db.query(func.count(SessionExercise.id)).join(
            SessionLog, SessionExercise.session_id == SessionLog.id
        ).filter(*filters, SessionExercise.exercise_type.in_(EXERCISES[metric])).group_by(SessionLog.id)
        return {"Exercises per session": Counter(str(n) for n, in sizes)}
    if metric == "reviewed":
        status = HomeworkCompletion.completion_status
        return {"Homework verdicts": dict(db.query(status, func.count()).join(
            SessionLog, HomeworkCompletion.current_session_id == SessionLog.id
        ).filter(*filters, status.in_(VERDICTS)).group_by(status).all())}
    if metric == "annotated":
        length = func.json_array_length if db.get_bind().dialect.name == "sqlite" else func.json_length
        target = case((LessonInk.target_key.like("draft:%"), "Draft"),
                      (LessonInk.target_key.like("preview:%"), "Preview"), else_="Worksheet")
        return {"Annotated pages": dict(db.query(target, func.count()).select_from(LessonInk).join(
            SessionLog, LessonInk.session_id == SessionLog.id
        ).filter(*filters, length(LessonInk.strokes) > 0).group_by(target).all())}
    return {}


def lesson_detail(db, metric, roster, start, end, span):
    measures = lesson_measures(db)
    filters = attended_sessions(roster, start, end)
    groups = lesson_groups(db, metric, filters)
    ratings = {}
    by_day = {start + timedelta(days=i): set() for i in range(span)}
    counts = Counter()
    tutors = set()
    match = measures.get(metric, SessionLog.id.isnot(None))
    rows = db.query(
        SessionLog.session_date, SessionLog.tutor_id, SessionLog.location, Student.grade,
        SessionLog.session_status, SessionLog.performance_rating, match.label("included"),
    ).outerjoin(Student, Student.id == SessionLog.student_id).filter(*filters)
    base = 0
    for day, tutor, centre, grade, status, rating, included in rows:
        base += 1
        if not included:
            continue
        tutors.add(tutor)
        by_day[day].add(tutor)
        counts[day] += 1
        if metric == "rated":
            stars = rating.count("⭐")
            score = ("★" * stars) if 1 <= stars <= 5 else "Other"
            groups.setdefault("Rating", Counter())[score] += 1
            for dimension, label in (("Centre", centre), ("Current grade", grade)):
                ratings.setdefault(dimension, {}).setdefault(label or "Unknown", Counter())[score] += 1
        groups.setdefault("Centre", Counter())[centre or "Unknown"] += 1
        groups.setdefault("Current grade", Counter())[grade or "Unknown"] += 1
        groups.setdefault("Weekday", Counter())[day.strftime("%a")] += 1
        if metric == "attended":
            groups.setdefault("Session type", Counter())[
                "Make-up" if status == SessionStatus.ATTENDED_MAKEUP.value else "Regular"
            ] += 1
    previous, prior_base = db.query(func.count(case((match, 1))), func.count(SessionLog.id)).filter(
        *attended_sessions(roster, start - timedelta(days=span), start - timedelta(days=1))
    ).one()
    return MetricDetail(
        total=sum(counts.values()), base=None if metric == "attended" else base,
        previous=previous, previous_base=None if metric == "attended" else prior_base,
        daily=[MetricDay(day=d, count=counts[d], staff=len(ids)) for d, ids in by_day.items()],
        groups=groups, staff=staff_members(db, tutors), ratings=ratings,
    )


def event_detail(db, metric, roster, start, end, span):
    day, key, actor = FeatureEvent.event_day, FeatureEvent.event_key, FeatureEvent.tutor_id
    keys = (metric,)
    if metric in ("search.open", "search.staff"):
        keys = OPEN_KEYS
    elif metric == "search.empty":
        keys = tuple(k for k in SEARCH_EVENT_KEYS if k.startswith("search.results."))
    elif metric not in ALLOWED_EVENT_KEYS:
        raise HTTPException(status_code=422, detail="Unknown statistic")

    prior = start - timedelta(days=span)
    if metric.startswith("search."):
        first = SEARCH_START
    else:
        # With no launch marker, avoid claiming zeros before the first observation.
        first = db.query(func.min(day)).filter(key.in_(keys), actor.in_(roster), day <= end).scalar()
    since = max(prior, first or start)
    rows = db.query(day, key, actor, func.count()).filter(
        day.between(since, end), actor.in_(roster), key.in_(keys)
    ).group_by(day, key, actor)
    groups = {}
    counts, bases = Counter(), Counter()
    people = [defaultdict(set), defaultdict(set)]
    distinct = metric in (DAILY, "search.staff")
    for d, event, tutor, n in rows:
        current = d >= start
        if metric == "search.empty":
            bases[current] += n
            if not event.endswith(".empty"):
                continue
            if current:
                groups.setdefault("No results", Counter())[event.split(".")[2].capitalize()] += n
        people[current][tutor].add(d)
        counts[d] += 1 if metric == DAILY else n
        if current and event in OPEN_KEYS:
            groups.setdefault("Entry points", Counter())[event.split(".")[-1].capitalize()] += n
    users = people[1]
    staff = staff_members(db, set(users), activity=users)
    if staff:
        groups["Days used per person"] = Counter(str(member.active_days) for member in staff)
    if metric in ("school_progress.shown", "school_progress.answered_unsure"):
        # Only these legacy events captured the school and grade at the time.
        for context, in db.query(FeatureEvent.context).filter(
            day.between(start, end), actor.in_(roster), key == metric
        ):
            for label in ("grade", "school"):
                value = (context or {}).get(label) if isinstance(context, dict) else None
                groups.setdefault(label.capitalize(), Counter())[value if isinstance(value, str) and value else "Unknown"] += 1

    daily = []
    for offset in range(span):
        d = start + timedelta(days=offset)
        if first and d >= first:
            n = sum(d in dates for dates in users.values())
            daily.append(MetricDay(day=d, count=n if distinct else counts[d], staff=n))
    previous = len(people[0]) if distinct else sum(n for d, n in counts.items() if d < start)
    return MetricDetail(
        total=len(users) if distinct else sum(row.count for row in daily),
        previous=previous if first and prior > first else None,
        base=bases[True] if metric == "search.empty" else None,
        previous_base=bases[False] if metric == "search.empty" and first and prior > first else None,
        daily=daily, groups=groups, staff=staff,
    )


@router.get("/events/statistic", response_model=MetricDetail)
def statistic(
    response: Response,
    metric: str = Query(..., max_length=64),
    days: Literal["7", "30", "90"] = Query("7"),
    day: Optional[date] = None,
    user: Tutor = Depends(require_admin_view),
    db: Session = Depends(get_db),
):
    response.headers["Cache-Control"] = "private, no-store"
    today = today_hk()
    roster = teaching_roster(today)
    span = int(days)
    start = today - timedelta(days=span - 1)
    if day and not start <= day <= today:
        raise HTTPException(status_code=422, detail="Date outside reporting period")
    if metric == "eligible":
        staff = staff_members(db, roster)
        return MetricDetail(total=len(staff), staff=staff, daily=[], groups={})
    detail = lesson_detail if metric == "attended" or metric in lesson_measures(db) else event_detail
    return detail(db, metric, roster, day or start, day or today, 1 if day else span)
