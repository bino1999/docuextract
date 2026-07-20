import { prisma } from '@docuextract/db';
import { enqueueJob, resumeEnrichmentOnly } from './runner.js';

// ─── Startup recovery ───────────────────────────────────────────────────────
// Since jobs now run in-process (no durable external queue), a server restart
// mid-job would otherwise strand it forever. On boot, pick up anything left
// in a non-terminal state and resume it.

export async function recoverStuckJobs(): Promise<void> {
  const stuckJobs = await prisma.job.findMany({
    where: { status: { in: ['queued', 'extracting', 'enriching'] } },
  });

  if (stuckJobs.length === 0) {
    console.log('[Recovery] No stuck jobs found on startup');
    return;
  }

  console.log(`[Recovery] Found ${stuckJobs.length} stuck job(s) — resuming`);

  for (const job of stuckJobs) {
    if (job.status === 'enriching') {
      // Extraction already succeeded and the uploaded PDF was already deleted —
      // only the enrichment stage needs to resume, transactions are intact.
      console.log(`[Recovery] Job ${job.id} was mid-enrichment — resuming enrichment only`);
      void resumeEnrichmentOnly(job.id);
      continue;
    }

    // 'queued' or 'extracting': the PDF is still on disk (extraction deletes it
    // only after a successful run) — clear any partial rows and restart the
    // whole pipeline, same cleanup the manual /jobs/:id/retry route performs.
    console.log(`[Recovery] Job ${job.id} was "${job.status}" — clearing partial rows and re-queuing`);
    await prisma.transaction.deleteMany({ where: { jobId: job.id } });
    await prisma.job.update({
      where: { id: job.id },
      data: { status: 'queued', errorMessage: null, totalRows: 0, approvedRows: 0, reviewRows: 0 },
    });
    enqueueJob({
      jobId: job.id,
      filePath: job.fileUrl,
      outletCode: job.outletCode,
      originalFilename: job.originalFilename,
    });
  }
}
