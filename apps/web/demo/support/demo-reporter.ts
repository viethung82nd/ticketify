import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  FullConfig,
  FullResult,
  Reporter,
  Suite,
  TestCase,
  TestResult,
} from '@playwright/test/reporter';
import { compose, type ScenarioResult } from '../compose';
import { redact } from './stage';

/**
 * Writes what each scenario actually did (status, the facts it verified, errors, its clips) to
 * `results/<project>.json`, then, after a `record` run, makes the videos and the manifest.
 */
export default class DemoReporter implements Reporter {
  private readonly results = new Map<string, ScenarioResult[]>();

  constructor(private readonly options: { outputDir: string }) {}

  /** A new run replaces the previous run's files of the same project (only those folders). */
  onBegin(_config: FullConfig, suite: Suite): void {
    for (const project of suite.suites.map((s) => s.title)) {
      const own = [join('screenshots', project), join('logs', project)];
      const shared = project === 'record' ? ['clips', 'raw', 'segments', 'video'] : [];
      for (const dir of [...own, ...shared]) {
        rmSync(join(this.options.outputDir, dir), { recursive: true, force: true });
      }
    }
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    const project = test.parent.project()?.name ?? 'default';
    const list = this.results.get(project) ?? [];
    list.push({
      id: test.title.slice(0, 2),
      title: test.title,
      status: result.status,
      durationMs: result.duration,
      verified: test.annotations
        .filter((a) => a.type === 'verified')
        .map((a) => a.description ?? ''),
      errors: result.errors.map((e) => redact((e.message ?? '').split('\n')[0] ?? '')),
      clips: result.attachments
        .filter((a) => a.name.startsWith('clip:') && a.body)
        .map((a) => a.body!.toString()),
    });
    this.results.set(project, list);
  }

  onEnd(_result: FullResult): void {
    const dir = join(this.options.outputDir, 'results');
    mkdirSync(dir, { recursive: true });
    for (const [project, list] of this.results) {
      list.sort((a, b) => a.id.localeCompare(b.id));
      writeFileSync(join(dir, `${project}.json`), JSON.stringify(list, null, 2) + '\n');
    }
    if (this.results.has('record')) compose(this.options.outputDir);
  }
}
