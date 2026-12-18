import 'reflect-metadata';
import { execFileSync, fork } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { NestFactory } from '@nestjs/core';
import { Queue } from 'bullmq';
import { Logger } from 'nestjs-pino';
import { AppConfig } from './config/app-config.service';
import { closeConnection, createQueueConnection } from './infra/queue/queue-connection';
import { QueueWorkers } from './infra/queue/queue-workers';
import { DemoModeRefused } from './modules/demo/demo-guard';
import { DemoAppModule } from './modules/demo/demo.module';
import { type BackfillReport, DemoRunner } from './modules/demo/demo-runner';

/**
 * Demo data (docs/development/demo.md), dev/demo databases only (DEMO_MODE, demo-guard.ts):
 *
 *   backfill [--days=90]  past days through the services, days already done skipped; one
 *                         process per demo cinema at most (--parallel=N, default: one per
 *                         cinema, one CPU left free)
 *   daily                 the 03:00 job once: plan 14 days ahead, finish yesterday, purge,
 *                         stock back to target
 *   purge [--cinemas]     delete all demo data; --cinemas: the demo cinemas too
 *   reset                 delete all demo data and cinemas, run the seed, plan ahead, backfill
 *   worker                BullMQ: the daily job at 03:00 cinema time, and the simulator every
 *                         DEMO_SIM_INTERVAL minutes when DEMO_SIMULATOR=true
 */
const DEMO_QUEUE = 'demo';
const USAGE =
  'Usage: main.demo.js backfill [--days=N] [--parallel=N] | daily | purge [--cinemas] | reset | worker';
const flagOf = (flags: string[], name: string) =>
  flags.find((flag) => flag.startsWith(`--${name}=`))?.slice(name.length + 3);

async function main(): Promise<void> {
  const [command, ...flags] = process.argv.slice(2).filter((arg) => arg !== '--');
  const days = Number(flagOf(flags, 'days') ?? 90);
  const parallelFlag = flagOf(flags, 'parallel');
  const shard = flagOf(flags, 'shard');
  if (!['backfill', 'daily', 'purge', 'reset', 'worker'].includes(command ?? '')) {
    throw new Error(USAGE);
  }
  if (!Number.isInteger(days) || days < 1 || days > 366) throw new Error('--days must be 1–366');
  const requested = Number(parallelFlag ?? Math.max(1, availableParallelism() - 1));
  if (!Number.isInteger(requested) || requested < 1)
    throw new Error('--parallel must be 1 or more');

  const app = await NestFactory.createApplicationContext(DemoAppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  const runner = app.get(DemoRunner);
  const database = runner.assertSafe();
  console.log(`Demo data on database ${database}`);
  const started = performance.now();
  const took = () => `${((performance.now() - started) / 1000).toFixed(1)} s`;

  if (command === 'worker') {
    await work(app.get(AppConfig), app.get(QueueWorkers), runner);
    return; // Runs until SIGINT/SIGTERM.
  }
  try {
    if (command === 'backfill' && shard) {
      // A child of a parallel backfill: its days only, the report back to the parent.
      const [index, count] = shard.split('/').map(Number);
      process.send!(await runner.backfill(days, { index: index!, count: count! }));
    } else if (command === 'backfill') {
      // Shards take whole cinemas (never share staff, counters or showtimes): no more than those.
      const parallel = Math.min(requested, (await runner.cast()).cinemas.length);
      console.log(JSON.stringify(await backfillInParallel(days, parallel), null, 2));
    } else if (command === 'daily') {
      console.log(JSON.stringify(await runner.daily(), null, 2));
    } else if (command === 'purge') {
      console.log('purged', await runner.purge(0, { cinemas: flags.includes('--cinemas') }));
    } else {
      console.log('purged', await runner.purge(0, { cinemas: true }));
      // The seed is idempotent; it plans its own showtimes and roster from today.
      execFileSync('pnpm', ['exec', 'prisma', 'db', 'seed'], { stdio: 'inherit', shell: true });
      console.log('planned', await runner.planAhead());
      const parallel = Math.min(requested, (await runner.cast()).cinemas.length);
      console.log(JSON.stringify(await backfillInParallel(days, parallel), null, 2));
    }
    console.log(`${command} done in ${took()}`);
  } finally {
    await app.close();
  }
}

/**
 * The backfill is CPU-bound in Node (Prisma's client runs in JS), and its cinemas are
 * independent: `parallel` processes of this script each take every n-th cinema, all days. Their
 * reports are added up (so `days` and `skipped` count each process's days).
 */
async function backfillInParallel(days: number, parallel: number): Promise<BackfillReport> {
  const reports = await Promise.all(
    Array.from(
      { length: parallel },
      (_, index) =>
        new Promise<BackfillReport>((resolve, reject) => {
          const child = fork(__filename, [
            'backfill',
            `--days=${days}`,
            `--shard=${index}/${parallel}`,
          ]);
          let report: BackfillReport | undefined;
          child.on('message', (message) => (report = message as BackfillReport));
          child.on('exit', (code) =>
            code === 0 && report ? resolve(report) : reject(new Error(`shard ${index} failed`)),
          );
        }),
    ),
  );
  const total: BackfillReport = { days: 0, skipped: 0, showtimes: 0, steps: {} };
  for (const report of reports) {
    total.days += report.days;
    total.skipped += report.skipped;
    total.showtimes += report.showtimes;
    for (const [label, count] of Object.entries(report.steps)) {
      total.steps[label] = (total.steps[label] ?? 0) + count;
    }
  }
  return total;
}

/** The repeatable jobs and their worker; stops cleanly on a signal. */
async function work(config: AppConfig, workers: QueueWorkers, runner: DemoRunner): Promise<void> {
  const connection = createQueueConnection(config.get('REDIS_URL'), 'producer');
  const queue = new Queue(DEMO_QUEUE, { connection });
  await queue.upsertJobScheduler(
    'demo-daily',
    { pattern: '0 3 * * *', tz: config.get('CINEMA_TZ') },
    { name: 'daily', opts: { removeOnComplete: 50, removeOnFail: 50 } },
  );
  if (config.get('DEMO_SIMULATOR')) {
    await queue.upsertJobScheduler(
      'demo-sim',
      { every: config.get('DEMO_SIM_INTERVAL') * 60_000 },
      { name: 'simulate', opts: { removeOnComplete: 50, removeOnFail: 50 } },
    );
  } else {
    await queue.removeJobScheduler('demo-sim');
  }
  workers.start(
    DEMO_QUEUE,
    async (job) => {
      const result = job.name === 'daily' ? await runner.daily() : await runner.simulate();
      console.log(`${job.name}: ${JSON.stringify(result)}`);
    },
    { concurrency: 1 },
  );
  console.log(
    `Demo worker: daily at 03:00 ${config.get('CINEMA_TZ')}, simulator ` +
      (config.get('DEMO_SIMULATOR') ? `every ${config.get('DEMO_SIM_INTERVAL')} min` : 'off'),
  );
  const stop = () => {
    void workers
      .closeAll()
      .then(() => queue.close())
      .then(() => closeConnection(connection))
      .finally(() => process.exit(0));
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(error instanceof DemoModeRefused ? 2 : 1);
});
