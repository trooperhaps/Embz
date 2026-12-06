import asyncio
import logging
import uuid

from fastapi import APIRouter, Depends, HTTPException

from core import db, now_iso, require_admin

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/admin/ai/jobs", dependencies=[Depends(require_admin)])
_tasks: set = set()


async def start_job(kind: str, fn, **meta) -> str:
    job = str(uuid.uuid4())
    await db.ai_jobs.insert_one({"id": job, "kind": kind, "status": "running", "progress": "Starting…", "at": now_iso(), **meta})

    async def run():
        try:
            result = await fn(job)
            await db.ai_jobs.update_one({"id": job}, {"$set": {"status": "done", "result": result, "progress": "Done"}})
        except HTTPException as e:
            await db.ai_jobs.update_one({"id": job}, {"$set": {"status": "failed", "error": str(e.detail)}})
        except Exception as e:
            logger.exception("job %s (%s) failed: %s", job, kind, e)
            await db.ai_jobs.update_one({"id": job}, {"$set": {"status": "failed", "error": "Unexpected error, try again"}})

    t = asyncio.create_task(run())
    _tasks.add(t)
    t.add_done_callback(_tasks.discard)
    return job


async def progress(job: str, text: str) -> None:
    await db.ai_jobs.update_one({"id": job}, {"$set": {"progress": text}})


@router.get("/{job}")
async def job_status(job: str):
    j = await db.ai_jobs.find_one({"id": job}, {"_id": 0})
    if not j:
        raise HTTPException(404, "Job not found")
    return j
