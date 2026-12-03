"""FUZJA: on-demand read-only interface (no scheduled fetch, no bets)."""
from __future__ import annotations

from datetime import datetime, timezone
from functools import lru_cache
import hashlib
import hmac
import os
import secrets
import threading
import time
from urllib.parse import urlparse

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer
from pydantic import BaseModel, Field

from superbet_value_lab import fetch_feed, sport_ids_config
from superscore import TEAMS, get_superscore_form, team_key

app = FastAPI(title="Superbet FUZJA", version="1.3.0")
COOKIE = "fuzja_reader_session"
COOKIE_SECONDS = 12 * 3600
LOCK = threading.Lock()
STATS = {"last_attempt": 0.0, "last_status": "not_requested", "count": 0, "window_start": 0.0}
BAD_LOGINS: dict[str, tuple[int, float]] = {}


def configured() -> bool:
    return len(os.getenv("APP_ACCESS_PASSWORD", "")) >= 6 and len(os.getenv("SESSION_SIGNING_KEY", "")) >= 32


def serializer() -> URLSafeTimedSerializer:
    if not configured():
        raise HTTPException(503, detail={"code": "SERVER_NOT_CONFIGURED"})
    return URLSafeTimedSerializer(os.environ["SESSION_SIGNING_KEY"], salt="fuzja-reader-session-v1")


def client_id(req: Request) -> str:
    # Never trust X-Forwarded-For from arbitrary clients without a trusted proxy setup.
    raw = req.client.host if req.client else "unknown"
    return hashlib.sha256(raw.encode()).hexdigest()[:16]


def owner_session(req: Request) -> None:
    ticket = req.cookies.get(COOKIE)
    if not ticket:
        raise HTTPException(401, detail={"code": "LOGIN_REQUIRED"})
    try:
        payload = serializer().loads(ticket, max_age=COOKIE_SECONDS)
    except (BadSignature, SignatureExpired):
        raise HTTPException(401, detail={"code": "LOGIN_EXPIRED"})
    if not isinstance(payload, dict) or payload.get("permission") != "manual_odds":
        raise HTTPException(401, detail={"code": "LOGIN_INVALID"})


def same_origin(req: Request) -> None:
    # Both browser POST endpoints require same-origin calls; CORS is not enabled.
    origin = req.headers.get("origin", "")
    if origin:
        u = urlparse(origin)
        if u.scheme != "https" or u.hostname != req.url.hostname or u.port not in (None, req.url.port):
            raise HTTPException(403, detail={"code": "CROSS_ORIGIN_DENIED"})
    if req.headers.get("sec-fetch-site", "same-origin") not in ("same-origin", "none"):
        raise HTTPException(403, detail={"code": "CROSS_SITE_DENIED"})


class LoginPayload(BaseModel):
    password: str = Field(min_length=1, max_length=128)


class ManualReadPayload(BaseModel):
    sport: str = "football"
    days: int = Field(default=1, ge=1, le=2)


@app.get("/health")
def health():
    return {"service": "running", "version": "1.3.0", "manual_button": True,
            "source_verified": False, "last_attempt_status": STATS["last_status"],
            "data_collected_at_startup": False, "configured": configured()}


@app.get("/api/superscore")
def superscore_form(team: str = ""):
    key = team_key(team) if 0 < len(team) <= 100 else ""
    if key not in TEAMS:
        return JSONResponse({"source":"Superscore","status":"unsupported"},status_code=404)
    try:
        data = get_superscore_form(key)
    except (RuntimeError, ValueError, OSError):
        return JSONResponse({"source":"Superscore","status":"unavailable"},status_code=502)
    return JSONResponse(data,headers={"Cache-Control":"public, max-age=120" if data["form"] else "no-store"})


@app.get("/api/session")
def session(req: Request):
    try:
        owner_session(req)
        return {"authenticated": True}
    except HTTPException:
        return {"authenticated": False}


@app.post("/api/login")
def login(body: LoginPayload, req: Request):
    same_origin(req)
    if not configured():
        raise HTTPException(503, detail={"code": "SERVER_NOT_CONFIGURED"})
    cid = client_id(req)
    now = time.monotonic()
    count, started = BAD_LOGINS.get(cid, (0, now))
    if now - started > 600:
        count, started = 0, now
    if count >= 5:
        raise HTTPException(429, detail={"code": "LOGIN_RATE_LIMITED", "retry_after_seconds": 600})
    if not hmac.compare_digest(body.password.encode(), os.environ["APP_ACCESS_PASSWORD"].encode()):
        BAD_LOGINS[cid] = (count + 1, started)
        raise HTTPException(401, detail={"code": "WRONG_PASSWORD"})
    BAD_LOGINS.pop(cid, None)
    token = serializer().dumps({"permission": "manual_odds", "nonce": secrets.token_hex(8)})
    out = JSONResponse({"authenticated": True})
    out.set_cookie(COOKIE, token, max_age=COOKIE_SECONDS, httponly=True, secure=True,
                   samesite="strict", path="/")
    out.headers["Cache-Control"] = "no-store"
    return out


@app.post("/api/logout")
def logout(req: Request):
    same_origin(req)
    out = JSONResponse({"authenticated": False})
    out.delete_cookie(COOKIE, path="/")
    return out


@app.post("/api/manual-odds")
def manual_odds(payload: ManualReadPayload, req: Request):
    same_origin(req)
    owner_session(req)
    sport = payload.sport.strip().lower()
    if sport == "soccer":
        sport = "football"
    if sport not in {"football", "basketball", "hockey", "nba", "nhl", "ahl"}:
        raise HTTPException(422, detail={"code":"UNSUPPORTED_SPORT"})
    cfg = sport_ids_config()
    if sport not in cfg:
        raise HTTPException(422, detail={"code": "MISSING_SPORT_ID", "sport": sport})
    # Global cooldown and bounded daily budget, because upstream access is not guaranteed.
    now = time.monotonic()
    with LOCK:
        if now - STATS["window_start"] > 24 * 3600:
            STATS["window_start"] = now
            STATS["count"] = 0
        if STATS["count"] >= 24:
            raise HTTPException(429, detail={"code":"DAILY_LIMIT_REACHED"})
        if now - STATS["last_attempt"] < 60:
            raise HTTPException(429, detail={"code":"COOLDOWN", "retry_after_seconds":60})
        STATS["last_attempt"] = now
        STATS["count"] += 1
    try:
        data = fetch_feed(sport=sport, days=payload.days)
    except (ValueError, KeyError) as exc:
        STATS["last_status"] = "SOURCE_SCHEMA_UNKNOWN"
        raise HTTPException(502, detail={"code":"SOURCE_SCHEMA_UNKNOWN", "no_retry":True}) from exc
    except RuntimeError as exc:
        msg = str(exc).lower()
        code = "UPSTREAM_ACCESS_DENIED" if "403" in msg or "401" in msg else \
               "UPSTREAM_RATE_LIMITED" if "429" in msg else "UPSTREAM_UNAVAILABLE"
        STATS["last_status"] = code
        raise HTTPException(503, detail={"code":code, "no_retry":True}) from exc
    except Exception as exc:
        STATS["last_status"] = "UPSTREAM_UNEXPECTED_ERROR"
        raise HTTPException(502, detail={"code":"UPSTREAM_UNEXPECTED_ERROR", "no_retry":True}) from exc
    STATS["last_status"] = "read_unverified_quote_time" if data.get("event_count") else "empty_feed"
    # Every explicit user request is a separate read; do not cache as live or write to D1.
    data.update({"trigger":"manual_user_button", "data_collected_at_startup":False,
                 "eligible_for_predictions":False, "bookmaker":"Superbet (source claimed)",
                 "quote_time_verified":False, "ready_for_predictions":False,
                 "source_quality":"reported_unverified"})
    out = JSONResponse(data, headers={"Cache-Control":"no-store"})
    return out


# Mount static web assets last so all API routes take precedence.
app.mount("/", StaticFiles(directory=os.path.join(os.path.dirname(__file__), "web"), html=True), name="site")