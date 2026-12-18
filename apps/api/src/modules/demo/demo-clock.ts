import { AsyncLocalStorage } from 'node:async_hooks';
import { ClockService } from '../../infra/clock/clock.service';
import { SystemClock } from '../../infra/clock/system-clock';

/**
 * The clock of the demo processes (main.demo.ts): the real time, except inside `at(time, fn)`,
 * where every service called by `fn` (and only by it, even with other calls running at the same
 * time) reads `time`. That is how the backfill makes past days through the real services.
 */
export class DemoClock extends ClockService {
  private readonly system = new SystemClock();
  private readonly pinned = new AsyncLocalStorage<number>();

  now(): Date {
    const at = this.pinned.getStore();
    return at === undefined ? this.system.now() : new Date(at);
  }

  at<T>(time: Date, fn: () => Promise<T>): Promise<T> {
    return this.pinned.run(time.getTime(), fn);
  }
}
