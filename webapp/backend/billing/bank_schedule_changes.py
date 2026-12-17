"""Show only changes traceable to the exact snapshot used for a bank file."""
from .bank_run_schemas import ScheduleDifference
from .drafts import digest
from .schedules import lesson_schedule

FIELDS = {
    'tutor_id': 'Tutor', 'location': 'Location', 'time_slot': 'Time', 'date': 'Date',
    'assigned_day': 'Day', 'assigned_time': 'Time', 'first_lesson_date': 'First lesson',
}


def _since_export(snapshot, expected):
    # Rebuild the same two keys written by schedules.finish_schedule_change.
    # A file may have been saved partway through the change history.
    events = snapshot.get('schedule_changes', [])
    if not events:
        return None
    base = {k: v for k, v in snapshot.items() if k not in ('teaching_schedules', 'schedule_changes')}
    if digest(base) == expected:
        return events
    teaching = {'enrollments': {}, 'lessons': {}}
    base.update(teaching_schedules=teaching, schedule_changes=[])
    for index, event in enumerate(events[:-1], 1):
        base['schedule_changes'].append(event)
        for item in event['enrollments']:
            teaching['enrollments'][str(item['id'])] = item['after']
        for item in event['lessons']:
            key = str(item['id'])
            saved = snapshot['teaching_schedules']['lessons'].get(key)
            if saved:
                teaching['lessons'][key] = {'original': saved['original'],
                    'current': {**saved['current'], **item['after']}}
        if digest(base) == expected:
            return events[index:]
    return None


def schedule_changes(snapshot, expected, enrollment_ids, sessions, student_id):
    """Compare first and last values for each linked lesson or enrollment."""
    events = _since_export(snapshot, expected)
    if not events:
        return None
    # Make-ups belong to the enrollment but do not have their own billing claims.
    lessons = {s.id: s for s in sessions if s.student_id == student_id and s.enrollment_id in enrollment_ids}
    states = {}
    for event in events:
        for kind in ('lessons', 'enrollments'):
            for item in event[kind]:
                key = (kind, item['id'])
                if key in states and states[key][1] != item['before']:
                    return None
                states[key] = (states.get(key, (item['before'],))[0], item['after'])
    changes = []
    for (kind, key), (before, after) in states.items():
        lesson = lessons.get(key) if kind == 'lessons' else None
        if kind == 'lessons' and (lesson is None or lesson_schedule(lesson) != after):
            return None
        enrollment = lesson.enrollment_id if lesson is not None else key
        if enrollment not in enrollment_ids:
            return None
        for field, label in FIELDS.items():
            if before.get(field) == after.get(field):
                continue
            changes.append(ScheduleDifference(
                makeup=lesson is not None and lesson.make_up_for_id is not None,
                enrollment_id=enrollment, lesson_date=before.get('date'), field=label,
                before=str(before[field]), current=str(after[field])))
    return sorted(changes, key=lambda change: (change.enrollment_id, str(change.lesson_date), change.field))
