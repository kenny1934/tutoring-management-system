"""Build a private page index from curriculum mappings and original exercise PDFs.

Run with PYTHONPATH=. from webapp/backend. Supply the concept IDs and read-only
Center or Developer root(s). The output belongs outside the public checkout.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile

import fitz

from curriculum.paths import normalize
from services.curriculum_pages import SKILLS, TOPICS, normalise


def build(rows, roots):
    groups = {}
    for row in rows:
        share = row["share"]
        relative = Path(row["rel"].replace("\\", "/"))
        if share not in roots or relative.is_absolute() or ".." in relative.parts:
            continue
        path = roots[share] / relative
        name = normalise(row["en"] + " " + row["zh"])
        topic = next((k for k, aliases in TOPICS.items() if any(a in name for a in aliases)), None)
        if not topic or not re.fullmatch(r"F[1-6]", row["grade"] or "") or not path.is_file():
            continue
        data = path.read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        alias = {"center": "Center", "developer": "Courseware Developer 中學"}[share]
        group = groups.setdefault(row["concept"], {
            "topic": topic,
            "grade": row["grade"],
            "aliases": set(TOPICS[topic]) | {normalise(row["en"]), normalise(row["zh"])},
            "pages": [],
        })
        with fitz.open(stream=data, filetype="pdf") as doc:
            for physical, page in enumerate(doc, 1):
                body = " ".join(page.get_text().split())
                # These exercise templates repeat filename_page/total before the questions.
                marker = re.search(re.escape(path.stem) + rf"_{physical}/{len(doc)}(?!\d)", body, re.I)
                if not marker:
                    continue
                body = body[marker.end():].strip()
                if re.match(r"answers?\b|solutions?\b|答案|解答", body, re.I):
                    break
                for label, _, evidence in SKILLS[topic]:
                    if (physical != 1 and label != "Coin word problems") or not re.search(evidence, body, re.I):
                        continue
                    group["pages"].append({
                        "path": f"[{alias}]/{relative.as_posix()}", "share": share,
                        "hash": digest, "page": physical, "lang": row["lang"],
                        "label": label, "grade": row["grade"],
                        "topic": row["zh"] if row["lang"] == "c" else row["en"],
                    })
                    # A printed courseware code is an alias only for a verified exercise.
                    code = re.match(r"(\d+)_EX", path.name, re.I)
                    if code:
                        group["aliases"].add(code[1])
    return [{**g, "aliases": sorted(g["aliases"])} for g in groups.values() if g["pages"]]


def mapping(ids):
    from database import SessionLocal
    from routers.curriculum import _files_for_concepts
    unique = {}
    with SessionLocal() as db:
        for r in _files_for_concepts(db, ids):
            n = normalize(r.file_path)
            share = {"Center": "center", "Courseware Developer 中學": "developer"}.get(n["alias"])
            if share and r.role == "exercise" and r.lang in ("c", "e") and r.file_basename.lower().endswith(".pdf"):
                unique[r.concept_id, share, n["match_path"]] = dict(concept=r.concept_id, share=share,
                    rel=n["match_path"], en=r.name_en, zh=r.name_zh, grade=r.concept_grade, lang=r.lang)
    return unique.values()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--concept", type=int, action="append", required=True)
    parser.add_argument("--center", type=Path)
    parser.add_argument("--developer", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    roots = {name: root for name, root in (("center", args.center), ("developer", args.developer)) if root}
    result = build(mapping(args.concept), roots)
    if not result:
        parser.error("No verified pages found. Check the curriculum entries and PDF roots.")
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=args.output.parent, delete=False) as f:
        json.dump(result, f, ensure_ascii=False)
    os.replace(f.name, args.output)
