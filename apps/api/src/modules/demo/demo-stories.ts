import type { DemoClock } from './demo-clock';

/**
 * Steps are run window by window of this much demo time. A step that must follow another
 * person's (a sale after the till opened, the close after the last sale) is planned at least one
 * window after it.
 */
export const STORY_WINDOW_MS = 30 * 60_000;

/** One action of a story, done at `at` on the demo clock. */
export interface StoryStep {
  at: Date;
  label: string;
  run: () => Promise<unknown>;
}

/**
 * What one customer, cashier or till does, in order. Stories of one `lane` (a person: a user owns
 * at most one PENDING booking per showtime, a cashier one till) never run at the same time.
 */
export interface Story {
  lane: string;
  steps: StoryStep[];
}

/** Counts by label: `done`, and `refused` with the error code when a service said no. */
export type StoryReport = Record<string, number>;

/**
 * Steps are taken in time order, one STORY_WINDOW_MS of demo time at a time. Inside a window the
 * lanes run side by side (up to `concurrency`), each step with its own time on the demo clock. A
 * refused step ends its story: what follows it
 * (paying a hold that failed) is skipped.
 */
export async function runStories(
  clock: DemoClock,
  stories: Story[],
  concurrency: number,
  report: StoryReport = {},
): Promise<StoryReport> {
  const failed = new Set<number>();
  const next = new Map<number, number>();
  const steps = stories
    .flatMap((story, s) => story.steps.map((step, i) => ({ story: s, index: i, step })))
    .sort((a, b) => a.step.at.getTime() - b.step.at.getTime() || a.index - b.index);

  let i = 0;
  while (i < steps.length) {
    const windowEnd =
      Math.floor(steps[i]!.step.at.getTime() / STORY_WINDOW_MS + 1) * STORY_WINDOW_MS;
    const lanes = new Map<string, typeof steps>();
    while (i < steps.length && steps[i]!.step.at.getTime() < windowEnd) {
      const entry = steps[i++]!;
      const lane = stories[entry.story]!.lane;
      lanes.set(lane, [...(lanes.get(lane) ?? []), entry]);
    }
    const queue = [...lanes.values()];
    const worker = async () => {
      for (let lane = queue.shift(); lane; lane = queue.shift()) {
        // A lane's steps in time order; a story's own steps also in their written order.
        lane.sort((a, b) => a.step.at.getTime() - b.step.at.getTime() || a.index - b.index);
        for (const { story, index, step } of lane) {
          if (failed.has(story) || (next.get(story) ?? 0) !== index) {
            failed.add(story);
            continue;
          }
          try {
            await clock.at(step.at, step.run);
            next.set(story, index + 1);
            report[step.label] = (report[step.label] ?? 0) + 1;
          } catch (error) {
            failed.add(story);
            const key = `${step.label} refused: ${codeOf(error)}`;
            report[key] = (report[key] ?? 0) + 1;
          }
        }
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
  }
  return report;
}

/** The API error code of a refusal (`apiException`), else the error's name. */
export function codeOf(error: unknown): string {
  const response = (error as { getResponse?: () => unknown }).getResponse?.();
  const code = (response as { code?: unknown } | undefined)?.code;
  if (typeof code === 'string') return code;
  return error instanceof Error ? error.message.slice(0, 80) : String(error);
}
