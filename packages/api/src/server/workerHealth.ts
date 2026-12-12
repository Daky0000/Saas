import { logger } from '../logger.ts';

interface WorkerState {
  running: boolean;
  lastStartedAt: string | null;
  lastCompletedAt: string | null;
  lastFailedAt: string | null;
  lastError: string | null;
  runs: number;
}
const workers = new Map<string, WorkerState>();

/** Avoid local overlap and record timer execution separately from API liveness. */
export async function runMonitoredWorker(name: string, work: () => Promise<unknown>) {
  const state = workers.get(name) || { running:false,lastStartedAt:null,lastCompletedAt:null,lastFailedAt:null,lastError:null,runs:0 };
  workers.set(name, state);
  if (state.running) return;
  state.running = true;
  state.lastStartedAt = new Date().toISOString();
  try {
    await work();
    state.lastCompletedAt = new Date().toISOString();
    state.lastError = null;
    state.runs++;
  } catch(error) {
    state.lastFailedAt = new Date().toISOString();
    state.lastError = (error instanceof Error ? error.message : 'Worker failed').slice(0,300);
    logger.error({ err:error,worker:name }, 'background_worker_failed');
  } finally { state.running = false; }
}

export function workerHealth() {
  return Object.fromEntries([...workers].map(([name,state]) => [name, { ...state }]));
}
