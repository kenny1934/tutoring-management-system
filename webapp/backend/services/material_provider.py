"""Select the courseware provider from the authenticated CSM tutor."""
import os
from functools import lru_cache
from threading import Lock

from fastapi import HTTPException
from google.auth.exceptions import GoogleAuthError
from google.auth.transport.requests import Request
from google.oauth2.id_token import fetch_id_token_credentials


_token_lock = Lock()


@lru_cache(maxsize=1)
def _credentials(audience: str):
    return fetch_id_token_credentials(audience, request=Request())


def provider(tutor_id: int) -> tuple[str, dict[str, str]]:
    base = os.getenv("MCKB_API_URL", "").rstrip("/")
    courseware = os.getenv("MCKB_COURSEWARE_URL", "").rstrip("/")
    selected = os.getenv("MCKB_COURSEWARE_TUTOR", "")
    if not courseware or selected not in ("all", str(tutor_id)):
        return base, {}
    try:
        with _token_lock:
            credentials = _credentials(os.getenv("MCKB_COURSEWARE_AUDIENCE") or courseware)
            if not credentials.valid:
                credentials.refresh(Request())
            return courseware, {"X-Serverless-Authorization": f"Bearer {credentials.token}"}
    except GoogleAuthError:
        raise HTTPException(503, "Courseware search is temporarily unavailable.") from None
