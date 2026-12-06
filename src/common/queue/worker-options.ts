import type { WorkerOptions } from 'bullmq';

/**
 * Worker settings for a hosted Redis billed per command (Upstash). An idle worker waits for jobs with one blocking
 * command; a new job wakes it at once, so a long wait only means fewer commands, not slower pickup. The stalled-job
 * check runs less often: a job left behind by a crash is picked up again within five minutes.
 *
 * Defaults are a 5 s wait and a 30 s check: about 3.6 million commands a month for the six idle workers. These come
 * to about 0.6 million.
 */
export const IDLE_FRIENDLY_WORKER = {
  drainDelay: 30,
  stalledInterval: 300_000,
} satisfies Partial<WorkerOptions>;

/** Worker options with the idle-friendly settings. */
export const workerOptions = (
  options: Partial<WorkerOptions> = {},
): Partial<WorkerOptions> => ({
  ...IDLE_FRIENDLY_WORKER,
  ...options,
});
