import type { JobEntry } from "../../port/session";

// A task that ended in less than this many milliseconds was a command the
// shell answered before a person could read it. It stays in the record and
// in the metrics panel; it does not belong in the rail, where a hundred of
// them bury the ones that took time or failed.
const TRIVIAL_ENDED_MS = 5000;

/** A finished task worth a line in the rail: it failed, it was stopped, or
 *  it took long enough that the wait was part of the work. */
export function isNotableJob(job: JobEntry): boolean {
  if (job.status === "running") return true;
  if (job.status !== "done") return true;
  if (job.endedAt == null) return true;
  return job.endedAt - job.startedAt >= TRIVIAL_ENDED_MS;
}

/** The jobs a rail shows: the ones still running, and the ones that ended in
 *  a way a person may still need to read. */
export function notableJobs(jobs: JobEntry[]): JobEntry[] {
  return jobs.filter(isNotableJob);
}
