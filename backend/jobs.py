import asyncio
import logging
import os
import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException

from core import db, now, now_iso, require_admin

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/admin/ai/jobs", dependencies=[Depends(require_admin)])
_tasks: set[asyncio.Task] = set()
STALE_JOB_ERROR = "Job did not finish. Check for partial results before trying again."


async def start_job(kind: str, fn, **meta) -> str:
    job = str(uuid.uuid4())
    await db.ai_jobs.insert_one({**meta, "id": job, "kind": kind, "status": "running",
                                 "progress": "Starting…", "at": now_iso(), "updated_at": now_iso()})

    async def finish(**changes):
        await db.ai_jobs.update_one({"id": job, "status": "running"},
                                    {"$set": {**changes, "updated_at": now_iso()}})

    async def run():
        try:
            result = await asyncio.wait_for(fn(job), timeout=45 if os.getenv("VERCEL") == "1" else 600)
            await finish(status="done", result=result, progress="Done")
        except TimeoutError:
            await finish(status="failed", error=STALE_JOB_ERROR)
        except asyncio.CancelledError:
            await finish(status="failed", error=STALE_JOB_ERROR)
            raise
        except HTTPException as exc:
            detail = exc.detail if exc.status_code < 500 and isinstance(exc.detail, str) else ""
            await finish(status="failed", error=detail or "Job could not finish")
        except Exception as exc:
            logger.error("Background job failed (%s)", type(exc).__name__)
            await finish(status="failed", error="Unexpected error, try again")

    if os.getenv("VERCEL") == "1":
        # A Function can freeze as soon as the HTTP response is sent.
        # Keep bounded jobs in this invocation until durable workers are configured.
        await run()
    else:
        task = asyncio.create_task(run())
        _tasks.add(task)
        task.add_done_callback(_complete_job)
    return job


def _complete_job(task: asyncio.Task) -> None:
    _tasks.discard(task)
    if not task.cancelled() and (exc := task.exception()) is not None:
        logger.error("Background job status update failed (%s)", type(exc).__name__)


async def shutdown_jobs() -> None:
    tasks = list(_tasks)
    for task in tasks:
        task.cancel()
    if tasks:
        await asyncio.gather(*tasks, return_exceptions=True)


async def progress(job: str, text: str) -> None:
    await db.ai_jobs.update_one({"id": job, "status": "running"},
                                {"$set": {"progress": text, "updated_at": now_iso()}})


@router.get("/{job}")
async def job_status(job: str):
    j = await db.ai_jobs.find_one({"id": job}, {"_id": 0})
    if not j:
        raise HTTPException(404, "Job not found")
    updated = j.get("updated_at") or j.get("at") or ""
    if j["status"] == "running" and updated < (now() - timedelta(minutes=15)).isoformat():
        result = await db.ai_jobs.update_one(
            {"id": job, "status": "running", "at": j["at"], "updated_at": j.get("updated_at")},
            {"$set": {"status": "failed", "error": STALE_JOB_ERROR, "updated_at": now_iso()}},
        )
        if result.modified_count:
            j.update(status="failed", error=STALE_JOB_ERROR)
        else:
            j = await db.ai_jobs.find_one({"id": job}, {"_id": 0})
    return j
