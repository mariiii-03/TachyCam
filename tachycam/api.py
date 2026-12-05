"""TachyCam HTTP API (Phase 3). The Phase 4 frontend talks only to these endpoints.

    uvicorn tachycam.api:app --host 127.0.0.1 --port 8000     # interactive docs at /docs

Environment:
    TACHYCAM_CONFIG        config file (default configs/default.yaml; configs/tuned.yaml after tuning)
    TACHYCAM_CORS_ORIGINS  comma-separated frontend origins allowed to call the API from a browser
                           (default: none, i.e. same-origin only)

Privacy: uploads go to a private temp directory that is deleted as soon as the request
ends. Nothing about the video (not even the file name) is logged or stored.
"""
from __future__ import annotations

import logging
import os
import pathlib
import tempfile
import threading
from typing import Literal

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import DISCLAIMER, __version__
from .config import load_config
from .pipeline import analyze_video
from .respiration import REASONS
from .triage import IMCI_BANDS
from .video import VideoError, ffmpeg_available

log = logging.getLogger("uvicorn.error.tachycam")  # shows up in the uvicorn log with no extra setup

CFG = load_config(os.environ.get("TACHYCAM_CONFIG"))
if os.environ.get("VERCEL"):  # Vercel Functions reject request bodies over 4.5 MB; say so in /api/info
    CFG["api"]["max_upload_mb"] = min(CFG["api"]["max_upload_mb"], 4)
MAX_BYTES = int(CFG["api"]["max_upload_mb"] * 1024 * 1024)
MULTIPART_SLACK = 64 * 1024  # form fields and boundaries around the file
CHUNK = 1024 * 1024
EXTENSIONS = {".mp4", ".m4v", ".mov", ".webm", ".mkv", ".avi", ".3gp"}
CONTENT_TYPES = {"video/mp4": ".mp4", "video/webm": ".webm", "video/quicktime": ".mov",
                 "video/x-matroska": ".mkv", "video/x-msvideo": ".avi", "video/3gpp": ".3gp"}
_slots = threading.BoundedSemaphore(CFG["api"]["max_concurrent"])
# The Phase 4 web app (static files). Next to tachycam/ both in the repo and in the Docker image.
FRONTEND_DIR = pathlib.Path(__file__).resolve().parent.parent / "frontend"


class Health(BaseModel):
    status: Literal["ok"]
    version: str
    ffmpeg: bool
    config_sha: str


class ImciBand(BaseModel):
    from_months: float
    to_months: float
    cutoff_bpm: int


class Info(BaseModel):
    version: str
    disclaimer: str
    accepted_extensions: list[str]
    max_upload_mb: float
    min_seconds: float
    max_seconds: float
    measurable_range_bpm: list[float]
    imci_bands: list[ImciBand]
    refusal_reasons: dict[str, str]


class Quality(BaseModel):
    concentration: float
    motion_px: float
    other_motion_px: float
    peak_count_bpm: float | None
    reasons: list[str]
    messages: list[str]


class TriageOut(BaseModel):
    level: Literal["FAST_BREATHING", "NOT_FAST", "RECOUNT", "OUT_OF_SCOPE"]
    cutoff_bpm: int | None
    message: str


class Waveform(BaseModel):
    sample_rate_hz: float
    signal: list[float]
    breath_times_s: list[float]


class AnalysisOut(BaseModel):
    version: str
    config_sha: str
    accepted: bool
    rate_bpm: float | None
    rate_rounded: int | None
    raw_estimate_bpm: float
    quality: Quality
    triage: TriageOut | None
    waveform: Waveform
    duration_s: float
    processing_ms: int
    disclaimer: str


app = FastAPI(
    title="TachyCam API",
    version=__version__,
    description="Breathing rate and WHO IMCI fast-breathing triage from a 10-60 s chest video. " + DISCLAIMER,
)


@app.middleware("http")
async def reject_oversized_uploads(request: Request, call_next):
    """Refuse big uploads from Content-Length before the body is read (copying enforces it again)."""
    length = request.headers.get("content-length", "")
    if request.method == "POST" and length.isdigit() and int(length) > MAX_BYTES + MULTIPART_SLACK:
        return JSONResponse({"detail": f"Video is larger than {CFG['api']['max_upload_mb']} MB."}, status_code=413)
    return await call_next(request)


# Added after the size check so CORS wraps it and browsers can read 413 errors too.
_origins = [o.strip() for o in os.environ.get("TACHYCAM_CORS_ORIGINS", "").split(",") if o.strip()]
if _origins:
    app.add_middleware(CORSMiddleware, allow_origins=_origins, allow_methods=["GET", "POST"], allow_headers=["*"])


@app.get("/api")
def root() -> dict:
    return {"name": "TachyCam API", "version": __version__, "docs": "/docs", "frontend": "/"}


@app.get("/api/health", response_model=Health)
def health() -> dict:
    return {"status": "ok", "version": __version__, "ffmpeg": ffmpeg_available(), "config_sha": CFG["_meta"]["sha"]}


@app.get("/api/info", response_model=Info)
def info() -> dict:
    """Everything the frontend needs to explain limits and refusals to the user."""
    v, s = CFG["video"], CFG["signal"]
    return {"version": __version__, "disclaimer": DISCLAIMER, "accepted_extensions": sorted(EXTENSIONS),
            "max_upload_mb": CFG["api"]["max_upload_mb"], "min_seconds": v["min_seconds"],
            "max_seconds": v["max_seconds"], "measurable_range_bpm": [s["lo_bpm"], s["hi_bpm"]],
            "imci_bands": [{"from_months": lo, "to_months": hi, "cutoff_bpm": c} for lo, hi, c in IMCI_BANDS],
            "refusal_reasons": REASONS}


def _suffix(upload: UploadFile) -> str:
    ext = pathlib.Path(upload.filename or "").suffix.lower()
    if ext in EXTENSIONS:
        return ext
    ctype = (upload.content_type or "").split(";")[0].strip().lower()
    if ctype in CONTENT_TYPES:  # e.g. a browser MediaRecorder blob named "blob"
        return CONTENT_TYPES[ctype]
    raise HTTPException(415, f"Unsupported file type. Send one of: {', '.join(sorted(EXTENSIONS))}.")


@app.post("/api/analyze", response_model=AnalysisOut,
          responses={413: {"description": "Upload too large"}, 415: {"description": "Not a video type"},
                     422: {"description": "Video unreadable, too short, or bad age"},
                     503: {"description": "Busy, retry shortly"}})
def analyze(video: UploadFile = File(..., description="10-60 s video of the chest"),
            age_months: float | None = Form(None, ge=0, le=1200,
                                            description="Child's age in months; enables IMCI triage")) -> dict:
    suffix = _suffix(video)
    with tempfile.TemporaryDirectory(prefix="tachycam-") as tmp:
        path = pathlib.Path(tmp) / f"upload{suffix}"
        size = 0
        with path.open("wb") as f:
            while chunk := video.file.read(CHUNK):
                size += len(chunk)
                if size > MAX_BYTES:
                    raise HTTPException(413, f"Video is larger than {CFG['api']['max_upload_mb']} MB.")
                f.write(chunk)
        if size == 0:
            raise HTTPException(422, "The uploaded file is empty.")
        if not _slots.acquire(timeout=CFG["api"]["queue_timeout_s"]):
            raise HTTPException(503, "Server is busy. Try again in a few seconds.", headers={"Retry-After": "10"})
        try:
            result = analyze_video(path, CFG, age_months)
        except VideoError as e:
            raise HTTPException(422, str(e)) from None
        finally:
            _slots.release()
    out = result.to_dict(CFG["waveform"]["out_hz"])
    log.info("analysed %.1f s in %d ms: accepted=%s reasons=%s",
             out["duration_s"], out["processing_ms"], out["accepted"], out["quality"]["reasons"])
    return out


# Mounted last so every API route above takes precedence. Serves index.html at "/".
if FRONTEND_DIR.is_dir():
    app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")
