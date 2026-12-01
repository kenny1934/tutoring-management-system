"""Find catalogue evidence for courseware search. MCKB authorizes each resulting path."""
import re
import unicodedata

from sqlalchemy import text

from curriculum.paths import normalize


SOURCE_LABELS = {
    "manual": "Topic",
    "code": "Chapter topic",
    "event": "Exam scope includes",
    "proxy": "Related year's exam scope includes",
    "ai": "Suggested topic",
}
GENERIC = {"revision", "revisions", "rev", "paper", "papers", "溫習", "試卷"}


def catalogue_terms(query):
    value = unicodedata.normalize("NFKC", query).casefold().strip()
    if not re.fullmatch(r"[\w\s./–-]+", value):
        return None
    value = re.sub(r"\b(?:form\s*|s)([1-6])\b", r"f\1", value)
    value = re.sub(r"\b(20\d\d)[/–-](\d\d)\b", r"\1-20\2", value)
    value = re.sub(r"\b(20\d\d)[/–](20\d\d)\b", r"\1-\2", value)
    words = re.findall(r"20\d\d-20\d\d|[^\W_]+", value)
    if not words or len(words) > 8 or any(len(w) < 2 for w in words):
        return None
    return list(dict.fromkeys(w for w in words if w not in GENERIC))


def paper_candidates(db, query, ext=None):
    terms = catalogue_terms(query)
    if terms is None:
        return []
    # Grade and year are structured constraints. Other words must each occur
    # in either the paper metadata or the same named curriculum concept.
    clauses, params = [], {}
    if ext:
        clauses.append("lower(p.file_basename) LIKE :suffix")
        params["suffix"] = "%" + ext.lower()
    text_fields = ("p.school", "p.file_basename", "p.exam_kind", "c.name_en", "c.name_zh", "c.strand")
    for index, term in enumerate(terms):
        key = f"word{index}"
        if re.fullmatch(r"f[1-6]", term):
            clauses.append(f"lower(p.grade) = :{key}")
            params[key] = term
        elif re.fullmatch(r"20\d\d-20\d\d", term):
            clauses.append(f"p.academic_year = :{key}")
            params[key] = term
        else:
            clauses.append("(" + " OR ".join(f"lower({field}) LIKE :{key}" for field in text_fields) + ")")
            params[key] = f"%{term}%"

    stmt = """SELECT p.id, p.file_path, p.grade, p.school, p.academic_year, p.exam_kind,
                     p.file_basename, c.name_en, c.name_zh, c.strand, pc.source, pc.confidence
              FROM exam_rev_papers p
              LEFT JOIN exam_rev_paper_concepts pc ON pc.paper_id = p.id
              LEFT JOIN curriculum_concepts c ON c.id = pc.concept_id"""
    if clauses:
        stmt += " WHERE " + " AND ".join(clauses)
    best = {}
    for row in db.execute(text(stmt), params).mappings():
        path = normalize(row["file_path"])
        if path["alias"] != "Courseware Developer 中學":
            continue
        facts = [row[k] for k in ("grade", "school", "academic_year", "exam_kind") if row[k]]
        direct = [field.casefold() for field in [row["file_basename"], *facts]]
        topic_terms = [term for term in terms if not any(term in field for field in direct)]
        topic = None
        if topic_terms:
            names = [name for name in (row["name_en"], row["name_zh"]) if name]
            label = SOURCE_LABELS.get(row["source"])
            if not names or not label:
                continue
            topic = " / ".join(name for name in names if any(term in name.casefold() for term in topic_terms))
            strand = row["strand"] or ""
            if any(term in strand.casefold() for term in topic_terms):
                topic = f"{strand.capitalize()} ({topic or names[0]})"
            if not topic:
                continue
            facts.append(f"{label} {topic}" if label.endswith("includes") else f"{label}: {topic}")
        strength = list(SOURCE_LABELS).index(row["source"]) + 1 if topic else 0
        rank = (strength, -float(row["confidence"] or 0) if topic else 0,
                -int(row["academic_year"][:4]), row["id"], topic or "")
        previous = best.get(row["id"])
        if previous is None or rank < previous[0]:
            canonical = f"[{path['alias']}]\\{path['match_path']}"
            best[row["id"]] = (rank, canonical, facts)
    return [(path, facts) for _, path, facts in sorted(best.values())[:6]]
