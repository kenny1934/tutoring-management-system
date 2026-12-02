"""Authenticated, read-only proxy to the Knowledge Base material provider."""
import hashlib
import hmac
import json
import os
import time

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from starlette.background import BackgroundTask
from starlette.responses import StreamingResponse
from urllib.parse import quote
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from services.material_refinements import SearchRefinement
from services import curriculum_pages
from services.material_provider import provider
from services.material_http import get_material_client
from services.material_timing import material_timings

from auth.dependencies import get_current_user, require_admin_write
from database import get_db
from curriculum.paths import answer_variant, normalize
from sqlalchemy import text
from sqlalchemy.orm import Session
from services.revision_paper_search import paper_candidates
from models import Tutor

router = APIRouter(prefix="/materials")


def request_materials(action: str, payload: dict, user: Tutor):
    base, provider_headers = provider(user.id)
    key = os.getenv("CSM_MATERIALS_BRIDGE_KEY", "")
    if not base or len(key) < 32:
        raise HTTPException(503, "Courseware search is not connected yet.")
    # The email is resolved by CSM authentication, never accepted from the browser.
    email = user.user_email.strip().lower()
    path = f"/api/integrations/csm/materials/{action}"
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
    timestamp = str(int(time.time()))
    message = "\n".join(("csm-materials-v1", timestamp, email, "POST", path, hashlib.sha256(body).hexdigest()))
    headers = {**provider_headers, "Content-Type": "application/json", "Accept-Encoding": "identity", "X-CSM-Email": email, "X-CSM-Timestamp": timestamp,
               "X-CSM-Signature": hmac.new(key.encode(), message.encode(), hashlib.sha256).hexdigest()}
    started = time.perf_counter()
    timings = material_timings.get()
    try:
        # A standalone Request does not inherit the pooled client's cookies or
        # defaults. Only this caller's freshly signed identity goes upstream.
        client = get_material_client()
        # Full-text work can finish after the former 20-second bridge cutoff.
        # Keep quick/metadata budgets and all non-read limits unchanged.
        extensions = {"timeout": {**client.timeout.as_dict(), "read": 60.0}} if action == "search" else {}
        response = client.send(httpx.Request("POST", base + path, content=body, headers=headers, extensions=extensions))
    except httpx.ReadTimeout:
        detail = "Page-text search is taking longer than expected. Please try again." if action == "search" else "Courseware search is temporarily unavailable."
        raise HTTPException(503, detail) from None
    except httpx.HTTPError:
        raise HTTPException(503, "Courseware search is temporarily unavailable.") from None
    finally:
        if timings is not None:
            timings["mckb_request"] = (time.perf_counter() - started) * 1000
    if response.status_code == 403:
        raise HTTPException(403, "Your Knowledge Base account needs access to this material source. Ask an administrator.")
    if response.status_code == 409 and action == "retry-extraction":
        raise HTTPException(409, "This file no longer needs a retry. Refresh the list.")
    if response.status_code == 404 and action in ("preview", "resolve", "retry-extraction"):
        raise HTTPException(404, "This material is no longer available.")
    if response.status_code == 422:
        try:
            detail = response.json().get("detail")
        except (ValueError, AttributeError):
            detail = None
        if detail == "Use at most eight words in each word field. Put longer phrases in Exact phrase.":
            raise HTTPException(422, detail)
        raise HTTPException(422, "Choose a page within this document." if action == "preview" else "Check the courseware search filters.")
    if not response.is_success:
        raise HTTPException(503, "Courseware search is temporarily unavailable.")
    try:
        result = response.json()
        search_ms = result.get("took_ms") if isinstance(result, dict) else None
        if timings is not None and action == "search" and type(search_ms) in (int, float) and 0 <= search_ms < float("inf"):
            timings["mckb_search"] = search_ms
        return result
    except ValueError:
        raise HTTPException(503, "Courseware search returned an invalid response.") from None


class MaterialSearch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    q: str = Field(default="", max_length=256)
    refine: SearchRefinement | None = None
    filename_first: bool | None = None
    share: str | None = None
    ext: str | None = Field(default=None, max_length=16)
    folder: str | None = Field(default=None, max_length=512)
    folder_scope: str = Field(default="subtree", pattern="^(subtree|current)$")
    modified: str | None = None
    sort: str = "relevance"
    page: int = Field(default=1, ge=1, le=1000)
    page_size: int = Field(default=20, ge=1, le=50)


@router.get("/sources")
def sources(user: Tutor = Depends(get_current_user)):
    result = request_materials("sources", {}, user)
    if curriculum_pages.configured(user.id) and "versioned_page_resolve" in result.get("features", []):
        result = {**result, "features": [*result["features"], "curriculum_pages"]}
    if any(source["id"] == "developer" for source in result.get("sources", [])):
        return {**result, "features": [*result.get("features", []), "revision_paper_catalogue"]}
    return result


class RevisionPaperSearch(BaseModel):
    offset: int = Field(default=0, ge=0)
    page_size: int = Field(default=3, ge=1, le=4)
    model_config = ConfigDict(extra="forbid")
    q: str = Field(min_length=2, max_length=256)
    ext: str | None = Field(default=None, pattern=r"^\.[A-Za-z0-9]{1,12}$")


@router.post("/revision-papers")
def revision_papers(data: RevisionPaperSearch, user: Tutor = Depends(get_current_user),
                    db: Session = Depends(get_db)):
    candidates = paper_candidates(db, data.q, data.ext)
    results = []
    # Stale catalogue paths must not occupy a request thread for an entire archive.
    stop = min(len(candidates), data.offset + 12)
    for index in range(data.offset, stop):
        path, facts = candidates[index]
        try:
            file = request_materials("resolve", {"path": path}, user)
        except HTTPException as error:
            if error.status_code == 403:
                return {"papers": []}  # The grant covers the whole Developer share.
            if error.status_code == 404:
                continue
            raise
        if file.get("share") == "developer" and file.get("file_id") and (not data.ext or file.get("ext") == data.ext.lower()):
            results.append({**file, "catalogue_facts": facts})
            if len(results) == data.page_size:
                stop = index + 1
                break
    if stop < len(candidates):
        return {"papers": results, "next_offset": stop}
    return {"papers": results}


class CurriculumPageQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    q: str = Field(min_length=2, max_length=256)
    share: str | None = None


@router.post("/curriculum-page")
def curriculum_page(data: CurriculumPageQuery, user: Tutor = Depends(get_current_user)):
    if not curriculum_pages.configured(user.id):
        return {"match": None}
    choices = curriculum_pages.candidates(data.q, data.share)
    for row in choices[:2]:
        try:
            file = request_materials("resolve", {"path": row["path"], "expected_hash": row["hash"]}, user)
        except HTTPException as error:
            if error.status_code in (403, 404):
                continue
            raise
        if (file.get("verified_hash") == row["hash"] and file.get("share") == row["share"]
                and file.get("ext") == ".pdf" and 0 < row["page"] <= (file.get("page_count") or 0)):
            file.pop("verified_hash")
            hint = {key: row[key] for key in ("topic", "grade", "label", "page")}
            return {"match": {**file, "curriculum_page": hint}}
    return {"match": None}


@router.post("/search")
def search(data: MaterialSearch, user: Tutor = Depends(get_current_user)):
    if not data.q.strip() and not (data.refine and (data.refine.any_words.strip() or data.refine.exact_phrase.strip())):
        if data.q.strip() or not data.share or not data.folder:
            raise HTTPException(422, "Enter some words or choose a source and folder.")
    return request_materials("search", data.model_dump(mode="json", exclude_none=True,
        exclude={"folder_scope"} if "folder_scope" not in data.model_fields_set else set()), user)


@router.post('/quick')
def quick(data: MaterialSearch, user: Tutor = Depends(get_current_user)):
    return request_materials('quick', data.model_dump(mode='json', exclude_none=True), user)


@router.post('/suggestions')
def suggestions(data: MaterialSearch, user: Tutor = Depends(get_current_user)):
    return request_materials('suggestions', data.model_dump(mode='json', exclude_none=True), user)


class MaterialFolder(BaseModel):
    model_config = ConfigDict(extra='forbid')
    share: str = Field(min_length=1, max_length=64)
    folder: str = Field(default='', max_length=512)
    after: str = Field(default='', max_length=512)


@router.post('/folders')
def folders(data: MaterialFolder, user: Tutor = Depends(get_current_user)):
    return request_materials('folders', data.model_dump(), user)


@router.get("/{file_id}/preview")
def preview(file_id: int, q: str = Query(default="", max_length=256), page: int | None = Query(default=None, ge=1, le=100000), refine: str | None = Query(default=None, max_length=2048), user: Tutor = Depends(get_current_user)):
    if file_id <= 0:
        raise HTTPException(404, "This material is no longer available.")
    options = {}
    if refine is not None:
        try:
            options["refine"] = SearchRefinement.model_validate_json(refine).model_dump(mode="json", exclude_none=True)
        except (ValidationError, ValueError):
            raise HTTPException(422, "Check the courseware search filters.") from None
    return request_materials("preview", {"file_id": file_id, "q": q, **({"page": page} if page is not None else {}), **options}, user)


@router.get("/{file_id}/raw")
def original(file_id: int, request: Request, download: bool = False, user: Tutor = Depends(get_current_user)):
    base, provider_headers = provider(user.id)
    key = os.getenv("CSM_MATERIALS_BRIDGE_KEY", "")
    if not base or len(key) < 32:
        raise HTTPException(503, "Courseware search is not connected yet.")
    if file_id <= 0:
        raise HTTPException(404, "The original PDF is unavailable. Try opening through connected folders.")
    byte_range = request.headers.get("range")
    import re
    if byte_range and (len(byte_range) > 100 or not re.fullmatch(r"bytes=(?:[0-9]+-[0-9]*|-[0-9]+)", byte_range)):
        raise HTTPException(416, "Choose a single byte range.")
    path = "/api/integrations/csm/materials/original"
    body = json.dumps({"file_id": file_id, "range": byte_range}, separators=(",", ":")).encode()
    email = user.user_email.strip().lower()
    timestamp = str(int(time.time()))
    message = "\n".join(("csm-materials-v1", timestamp, email, "POST", path, hashlib.sha256(body).hexdigest()))
    headers = {**provider_headers, "Content-Type": "application/json", "Accept-Encoding": "identity", "X-CSM-Email": email, "X-CSM-Timestamp": timestamp,
        "X-CSM-Signature": hmac.new(key.encode(), message.encode(), hashlib.sha256).hexdigest()}
    client = httpx.Client(timeout=httpx.Timeout(65, connect=5), follow_redirects=False)
    try:
        response = client.send(client.build_request("POST", base+path, content=body, headers=headers), stream=True)
    except httpx.HTTPError:
        client.close()
        raise HTTPException(503, "The original PDF service is temporarily unavailable.") from None
    def close():
        response.close()
        client.close()
    if response.status_code not in (200, 206) or response.headers.get("content-type", "").split(";")[0] != "application/pdf":
        status = response.status_code
        close()
        messages = {403: "Your Knowledge Base account needs access to this courseware.", 404: "The original PDF is unavailable. Try opening through connected folders.",
            409: "The original has changed. It needs reindexing before opening.", 415: "Original preview supports PDFs only.",
            416: "Requested data is outside this PDF."}
        raise HTTPException(status if status in messages else 503, messages.get(status, "The office PDF gateway is offline or not connected."))
    def chunks():
        try:
            yield from response.iter_bytes(128 * 1024)
        finally:
            close()
    forwarded = {key: response.headers[key] for key in ("content-length", "content-range", "accept-ranges", "etag", "content-disposition") if key in response.headers}
    if download:
        forwarded["content-disposition"] = re.sub(r"^[^;]+", "attachment", response.headers.get("content-disposition", f"inline; filename*=UTF-8''{quote(f'material-{file_id}.pdf')}"))
    forwarded["Cache-Control"] = "private, no-store"
    forwarded["Content-Encoding"] = "identity"
    forwarded["X-Content-Type-Options"] = "nosniff"
    return StreamingResponse(chunks(), status_code=response.status_code, media_type="application/pdf", headers=forwarded, background=BackgroundTask(close))


class ResolveMaterial(BaseModel):
    model_config = ConfigDict(extra="forbid")
    path: str = Field(min_length=1, max_length=2048)
    allow_folder: bool = False


@router.post("/paired-answer")
def paired_answer(data: ResolveMaterial, user: Tutor = Depends(get_current_user),
                  db: Session = Depends(get_db)):
    worksheet = normalize(data.path)
    if worksheet["alias"] != "Courseware Developer 中學":
        return {"answer": None}
    try:
        source = request_materials("resolve", {"path": data.path}, user)
        if source.get("share") != "developer":
            return {"answer": None}
        variants = db.execute(text("SELECT variant_paths FROM exam_rev_papers WHERE match_path = :path"),
                              {"path": worksheet["match_path"]}).scalar()
        candidate = answer_variant(json.loads(variants), pdf_only=True) if variants else None
        if not candidate:
            return {"answer": None}
        key = normalize(candidate)
        if key["alias"] != worksheet["alias"] or key["match_path"].casefold() == worksheet["match_path"].casefold():
            return {"answer": None}
        path = f"[{key['alias']}]\\{key['match_path']}"
        answer = request_materials("resolve", {"path": path}, user)
    except HTTPException as error:
        if error.status_code == 404:
            return {"answer": None}
        raise
    if answer.get("share") != "developer" or answer.get("ext") != ".pdf":
        return {"answer": None}
    return {"answer": {"path": answer["nas_path"], "fileId": answer["file_id"], "source": "mckb"}}


@router.post("/resolve")
def resolve(data: ResolveMaterial, user: Tutor = Depends(get_current_user)):
    path = data.path.strip().strip('"\'').replace("/", "\\")
    options = {"allow_folder": True} if data.allow_folder else {}
    if not path.startswith("\\") or path.startswith("\\\\"):
        return request_materials("resolve", {"path": path, **options}, user)
    parts = path[1:].split("\\")
    if any(part in ("", ".", "..") or ":" in part for part in parts):
        raise HTTPException(404, "This material is no longer available.")
    candidates = ["[Center]" + path, "[Courseware Developer 中學]" + path,
                  "[MSA Staff]" + (path if parts[0].casefold() == "scan" else "\\scan" + path)]
    matches = []
    forbidden = 0
    for candidate in candidates:
        try:
            found = request_materials("resolve", {"path": candidate, **options}, user)
            matches.append({**found, "nas_path": candidate})
        except HTTPException as error:
            if error.status_code == 403:
                forbidden += 1
            if error.status_code not in (403, 404):
                raise
    if len(matches) > 1:
        raise HTTPException(409, "More than one courseware file matches this saved path. Choose it through courseware search.")
    if not matches and forbidden == len(candidates):
        raise HTTPException(403, "Your Knowledge Base account needs access to this material source. Ask an administrator.")
    if not matches:
        raise HTTPException(404, "This material is no longer available.")
    return matches[0]


class IndexHealthInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    share: str | None = None
    page: int = Field(default=1, ge=1, le=10000)
    page_size: int = Field(default=20, ge=1, le=50)


class RetryExtractionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    file_id: int = Field(gt=0)


@router.post("/index-health")
def index_health(data: IndexHealthInput, user: Tutor = Depends(require_admin_write)):
    return request_materials("index-health", data.model_dump(), user)


@router.post("/retry-extraction")
def retry_extraction(data: RetryExtractionInput, user: Tutor = Depends(require_admin_write)):
    return request_materials("retry-extraction", data.model_dump(), user)
