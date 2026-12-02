"""Conservative matching against offline, page-verified curriculum exercises."""
from functools import lru_cache
import json
import os
from pathlib import Path
import re
import unicodedata


# Atlas names identify the topic while these aliases describe how tutors ask for it.
TOPICS = {
    "equations": ("simultaneous equations", "simultaneous linear equations", "linear equations in two unknowns",
                  "pair of linear equations", "聯立二元一次方程", "聯立方程", "二元一次方程"),
    "percentage": ("percentages", "percentage", "百分法", "百分比"),
    "pythagoras": ("pythagoras theorem", "pythagorean theorem", "pythagoras", "畢氏定理", "勾股定理"),
}
# Each skill belongs to one topic. Evidence patterns apply to the exercise body only.
SKILLS = {
    "equations": [
        ("Coin word problems", ("coin word problems", "coin problems", "coins", "coin", "硬幣", "錢幣"),
         r"coins.{0,150}(?:find|how many)|硬幣.{0,90}求"),
        ("Substitution", ("substitution", "代入消元法", "代入法"), r"method of substitution|利用代入消元法"),
        ("Elimination", ("elimination", "加減消元法", "消去法"), r"method of elimination|以加減消元法"),
        ("Graphical method", ("graphical method", "graphically", "圖解法", "圖像法"), r"use the figures given to solve|根據所提供的圖像"),
        ("Word problems", ("word problems", "applications", "應用題", "文字題"), r"sum of the ages|現在的年齡"),
    ],
    "percentage": [
        ("Discount", ("discounts", "discount", "折扣"), r"discount per cent|折扣百分率"),
        ("Profit and loss", ("profit and loss", "profit", "loss", "盈利", "虧蝕"), r"selling prices and profits|售價和盈利"),
    ],
    "pythagoras": [
        ("Converse", ("converse", "逆定理"), r"determine whether each of the following triangles|判別下列各三角形是否直角三角形"),
        ("Applications", ("applications", "word problems", "應用題"), r"vertical pole.{0,160}(?:cable|wire)|鋼纜.{0,100}求"),
    ],
}
FILLER = ("please", "find", "show", "me", "solve", "using", "with", "by", "the", "a", "of",
          "on", "for", "practice", "exercises", "exercise", "worksheets", "worksheet", "練習", "用", "的")


def normalise(value):
    value = unicodedata.normalize("NFKC", value).casefold().replace("’", "").replace("'", "")
    return " ".join(value.split())


def phrase(value):
    # English words and codes must match whole tokens, including beside Chinese text.
    return r"(?<![a-z0-9])" + re.escape(value) + r"(?![a-z0-9])" if value.isascii() else re.escape(value)


def consume(text, aliases):
    for alias in sorted(aliases, key=len, reverse=True):
        text, count = re.subn(phrase(alias), " ", text)
        if count:
            return text
    return None


@lru_cache(maxsize=1)
def _load(path, modified):
    with open(path, encoding="utf-8") as source:
        return json.load(source)


def configured(tutor_id):
    return bool(os.getenv("CURRICULUM_PAGE_INDEX")) and os.getenv("CURRICULUM_PAGE_TUTOR") in ("all", str(tutor_id))


def candidates(query, share=None):
    path = os.getenv("CURRICULUM_PAGE_INDEX")
    if not path:
        return []
    try:
        index = _load(path, Path(path).stat().st_mtime_ns)
    except (OSError, ValueError):
        return []
    text = normalise(query)
    preferred = "c" if re.search(r"[\u3400-\u9fff]", text) else "e"
    matches = []
    for group in index:
        grade = group["grade"]
        remainder = consume(text, (grade.lower(), "form " + grade[1:], "中" + "一二三四五六"[int(grade[1:])-1]))
        remainder = consume(text if remainder is None else remainder, group["aliases"])
        if remainder is None:
            continue
        for label, aliases, _ in SKILLS[group["topic"]]:
            left = consume(remainder, aliases)
            if left is None:
                continue
            if label == "Coin word problems":
                left = consume(left, ("word problems", "應用題", "文字題")) or left
            for filler in FILLER:
                left = re.sub(phrase(filler), " ", left)
            if left.strip():
                continue
            choices = [r for r in group["pages"] if r["label"] == label and (not share or r["share"] == share)]
            if choices:
                matches.append(sorted(choices, key=lambda r: (r["lang"] != preferred, r["page"], r["path"])))
    # Ambiguous topic assignments require ordinary search.
    return matches[0] if len(matches) == 1 else []
