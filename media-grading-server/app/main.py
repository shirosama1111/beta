from __future__ import annotations
import asyncio
import hmac
import json
import mimetypes
import os
import re
import subprocess
import shutil
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator
from dotenv import load_dotenv
from fastapi import BackgroundTasks, Depends, FastAPI, File, Header, HTTPException, UploadFile
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel
from app.grading import grade_pair
load_dotenv()
DATA_DIR = Path(os.getenv("MEDIA_DATA_DIR", "./data")).resolve()
VIDEO_DIR = DATA_DIR / "videos"
DATABASE_PATH = DATA_DIR / "jobs.sqlite3"
WORK_DIR = DATA_DIR / "work"
API_KEY = os.getenv("MEDIA_API_KEY", "replace-this-local-key")
API_SUBJECT = os.getenv("MEDIA_API_SUBJECT", "local-development")
MAX_UPLOAD_BYTES = int(os.getenv("MAX_UPLOAD_SIZE_MB", "500")) * 1024 * 1024
ALLOWED_EXTENSIONS = {".mp4", ".mov", ".m4v", ".webm", ".avi", ".mkv"}
CHUNK_SIZE = 1024 * 1024
GPU_LOCK = asyncio.Lock()
app = FastAPI(title="Local GPU Media/Grading Server", version="1.0.0")
@contextmanager
def database() -> Iterator[sqlite3.Connection]:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DATABASE_PATH, timeout=30)
    connection.row_factory = sqlite3.Row
    try:
        yield connection
        connection.commit()
    finally:
        connection.close()
def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()
def initialize_storage() -> None:
    VIDEO_DIR.mkdir(parents=True, exist_ok=True)
    WORK_DIR.mkdir(parents=True, exist_ok=True)
    with database() as connection:
        connection.execute(
            """CREATE TABLE IF NOT EXISTS videos (
                video_id TEXT PRIMARY KEY,
                file_name TEXT NOT NULL,
                created_at TEXT NOT NULL
            )"""
        )
        connection.execute(
            """CREATE TABLE IF NOT EXISTS jobs (
                job_id TEXT PRIMARY KEY,
                source_video_id_a TEXT NOT NULL,
                source_video_id_b TEXT NOT NULL,
                status TEXT NOT NULL,
                job_output TEXT,
                error_summary TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )"""
        )
        connection.execute(
            "UPDATE jobs SET status = 'failed', error_summary = ?, updated_at = ? "
            "WHERE status IN ('queued', 'running')",
            ("Server restarted before this local job finished.", utc_now()),
        )
    for child in WORK_DIR.iterdir():
        if child.is_dir():
            shutil.rmtree(child, ignore_errors=True)
        else:
            child.unlink(missing_ok=True)
def require_auth(
    x_wham_subject: str | None = Header(default=None, alias="X-WHAM-Subject"),
    x_wham_api_key: str | None = Header(default=None, alias="X-WHAM-Api-Key"),
) -> None:
    if not API_KEY or API_KEY.startswith("replace-"):
        raise HTTPException(status_code=503, detail="Configure a private MEDIA_API_KEY before using the media API")
    if not x_wham_subject or not x_wham_api_key:
        raise HTTPException(status_code=401, detail="Missing X-WHAM-Subject or X-WHAM-Api-Key header")
    if not hmac.compare_digest(x_wham_subject, API_SUBJECT) or not hmac.compare_digest(x_wham_api_key, API_KEY):
        raise HTTPException(status_code=401, detail="Invalid local API credentials")
@app.on_event("startup")
def startup() -> None:
    initialize_storage()
@app.get("/health")
def health() -> dict[str, str | bool]:
    python = Path(os.getenv("GVHMR_PYTHON", "")).expanduser()
    repo = Path(os.getenv("GVHMR_REPO", "")).expanduser()
    checkpoint = Path(os.getenv("GVHMR_CHECKPOINT", "")).expanduser()
    gpu_visible = False
    nvidia_smi = shutil.which("nvidia-smi")
    if nvidia_smi:
        try:
            gpu_visible = subprocess.run(
                [nvidia_smi, "-L"],
                check=False,
                capture_output=True,
                timeout=2,
            ).returncode == 0
        except subprocess.TimeoutExpired:
            gpu_visible = False
    return {
        "status": "ok",
        "grading_model": "GVHMR",
        "model_configured": python.is_file() and repo.is_dir() and checkpoint.is_file(),
        "gpu_visible": gpu_visible,
    }
@app.post("/v1/videos/upload", dependencies=[Depends(require_auth)])
async def upload_video(file: UploadFile = File(...)) -> dict[str, str]:
    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in ALLOWED_EXTENSIONS:
        raise HTTPException(status_code=415, detail="Unsupported video extension")
    video_id = str(uuid.uuid4())
    file_name = f"{video_id}{suffix}"
    destination = VIDEO_DIR / file_name
    temporary = VIDEO_DIR / f".{video_id}.upload"
    total = 0
    try:
        with temporary.open("wb") as output:
            while chunk := await file.read(CHUNK_SIZE):
                total += len(chunk)
                if total > MAX_UPLOAD_BYTES:
                    raise HTTPException(
                        status_code=413,
                        detail=f"Upload exceeds {MAX_UPLOAD_BYTES // (1024 * 1024)} MB limit",
                    )
                output.write(chunk)
        if total == 0:
            raise HTTPException(status_code=400, detail="Uploaded video is empty")
        temporary.replace(destination)
        with database() as connection:
            connection.execute(
                "INSERT INTO videos(video_id, file_name, created_at) VALUES (?, ?, ?)",
                (video_id, file_name, utc_now()),
            )
    except Exception:
        temporary.unlink(missing_ok=True)
        destination.unlink(missing_ok=True)
        raise
    finally:
        await file.close()
    return {"video_id": video_id}
def get_video(video_id: str) -> tuple[Path, str]:
    try:
        uuid.UUID(video_id)
    except (ValueError, AttributeError) as error:
        raise HTTPException(status_code=404, detail="Video not found") from error
    with database() as connection:
        row = connection.execute("SELECT file_name FROM videos WHERE video_id = ?", (video_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Video not found")
    path = VIDEO_DIR / row["file_name"]
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Video file is missing from local storage")
    return path, row["file_name"]
def parse_range(range_header: str, size: int) -> tuple[int, int]:
    match = re.fullmatch(r"bytes=(\d*)-(\d*)", range_header.strip())
    if not match or size <= 0:
        raise ValueError("Invalid byte range")
    first, last = match.groups()
    if not first:
        suffix_length = int(last or "0")
        if suffix_length <= 0:
            raise ValueError("Invalid suffix range")
        return max(size - suffix_length, 0), size - 1
    start = int(first)
    end = int(last) if last else size - 1
    if start >= size or end < start:
        raise ValueError("Range is not satisfiable")
    return start, min(end, size - 1)
@app.get(
    "/v1/videos/{video_id}/download",
    dependencies=[Depends(require_auth)],
    response_model=None,
)
def download_video(
    video_id: str,
    range_header: str | None = Header(default=None, alias="Range"),
) -> StreamingResponse | JSONResponse:
    path, file_name = get_video(video_id)
    size = path.stat().st_size
    media_type = mimetypes.guess_type(file_name)[0] or "application/octet-stream"
    start, end = 0, size - 1
    status_code = 200
    headers = {"Accept-Ranges": "bytes", "Content-Length": str(size)}
    if range_header:
        try:
            start, end = parse_range(range_header, size)
        except ValueError:
            return JSONResponse(
                status_code=416,
                content={"detail": "Requested range is not satisfiable"},
                headers={"Content-Range": f"bytes */{size}", "Accept-Ranges": "bytes"},
            )
        status_code = 206
        headers["Content-Range"] = f"bytes {start}-{end}/{size}"
        headers["Content-Length"] = str(end - start + 1)
    def stream() -> Iterator[bytes]:
        with path.open("rb") as video:
            video.seek(start)
            remaining = end - start + 1
            while remaining:
                chunk = video.read(min(CHUNK_SIZE, remaining))
                if not chunk:
                    break
                remaining -= len(chunk)
                yield chunk
    return StreamingResponse(stream(), status_code=status_code, media_type=media_type, headers=headers)
class CreateJobRequest(BaseModel):
    source_video_id_a: str
    source_video_id_b: str
@app.post("/v1/pose-grade/jobs", dependencies=[Depends(require_auth)])
def create_grading_job(request: CreateJobRequest, background_tasks: BackgroundTasks) -> dict[str, str]:
    get_video(request.source_video_id_a)
    get_video(request.source_video_id_b)
    job_id = str(uuid.uuid4())
    now = utc_now()
    with database() as connection:
        connection.execute(
            """INSERT INTO jobs(job_id, source_video_id_a, source_video_id_b, status, created_at, updated_at)
               VALUES (?, ?, ?, 'queued', ?, ?)""",
            (job_id, request.source_video_id_a, request.source_video_id_b, now, now),
        )
    background_tasks.add_task(run_grading_job, job_id)
    return {"job_id": job_id, "status": "queued"}
async def run_grading_job(job_id: str) -> None:
    with database() as connection:
        row = connection.execute("SELECT * FROM jobs WHERE job_id = ?", (job_id,)).fetchone()
    if row is None:
        return
    try:
        async with GPU_LOCK:
            with database() as connection:
                connection.execute(
                    "UPDATE jobs SET status = 'running', updated_at = ? WHERE job_id = ?",
                    (utc_now(), job_id),
                )
            result = await asyncio.to_thread(
                grade_pair,
                str(get_video(row["source_video_id_a"])[0]),
                str(get_video(row["source_video_id_b"])[0]),
            )
        if not isinstance(result.get("score"), (int, float)) or not isinstance(
            result.get("raw_distance"), (int, float)
        ):
            raise ValueError("Grading adapter must return numeric score and raw_distance")
        with database() as connection:
            connection.execute(
                "UPDATE jobs SET status = 'success', job_output = ?, updated_at = ? WHERE job_id = ?",
                (json.dumps(result), utc_now(), job_id),
            )
    except Exception as error:
        with database() as connection:
            connection.execute(
                "UPDATE jobs SET status = 'failed', error_summary = ?, updated_at = ? WHERE job_id = ?",
                (f"{type(error).__name__}: {error}"[:500], utc_now(), job_id),
            )
@app.get("/v1/jobs/{job_id}", dependencies=[Depends(require_auth)])
def get_job_status(job_id: str) -> dict[str, object]:
    with database() as connection:
        row = connection.execute("SELECT * FROM jobs WHERE job_id = ?", (job_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Grading job not found")
    response: dict[str, object] = {"status": row["status"]}
    if row["status"] == "success":
        response["job_output"] = json.loads(row["job_output"] or "{}")
    elif row["status"] == "failed":
        response["error_summary"] = row["error_summary"] or "Grading failed"
    return response