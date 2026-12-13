/**
 * Turns the recorded clips into the demo videos and writes `manifest.json`. Runs after the
 * `record` project (demo reporter), or on its own to retry the video step:
 *
 *   node apps/web/demo/compose.ts            (pnpm demo:compose)
 *
 * Only clips of scenarios that passed are used. Needs `ffmpeg` (with libx264) on PATH; without it
 * the clips stay WebM and the manifest marks the MP4s as blocked, with the reason.
 * Plain TypeScript with no local imports, so Node runs it directly (type stripping).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export interface ScenarioResult {
  id: string;
  title: string;
  status: string;
  durationMs: number;
  verified: string[];
  errors: string[];
  clips: string[];
}

interface Artifact {
  path: string;
  kind: 'video' | 'clip' | 'screenshot' | 'log' | 'results';
  scenario?: string;
  bytes: number;
  ok: boolean;
}

interface VideoEntry {
  file: string;
  status: 'generated' | 'blocked' | 'skipped';
  reason?: string;
  scenarios: string[];
  seconds?: number;
}

const ffmpegVersion = (): string | null => {
  try {
    return execFileSync('ffmpeg', ['-hide_banner', '-version'], { encoding: 'utf8' }).split(
      '\n',
    )[0]!;
  } catch {
    return null;
  }
};

const run = (args: string[]) =>
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
    stdio: 'inherit',
  });

const H264 = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-an'];
const FIT =
  'scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=0x120f26,fps=30,setsar=1';

/** Seconds of a video, read from ffmpeg's own report (no ffprobe needed). */
function seconds(file: string): number | undefined {
  try {
    execFileSync('ffmpeg', ['-hide_banner', '-i', file], { encoding: 'utf8', stdio: 'pipe' });
  } catch (error) {
    const text = String((error as { stderr?: string }).stderr ?? '');
    const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(text);
    if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  }
  return undefined;
}

/** One 1920 × 1080 H.264 segment per scenario: two side-by-side sessions are stacked. */
function segment(scenario: ScenarioResult, dir: string): string {
  const out = join(dir, `${scenario.id}.mp4`);
  if (scenario.clips.length === 2 && scenario.id.startsWith('03')) {
    run([
      '-i',
      scenario.clips[0]!,
      '-i',
      scenario.clips[1]!,
      '-filter_complex',
      '[0:v]scale=960:1080,setsar=1[a];[1:v]scale=960:1080,setsar=1[b];[a][b]hstack=inputs=2,fps=30[v]',
      '-map',
      '[v]',
      ...H264,
      out,
    ]);
    return out;
  }
  const parts = scenario.clips.map((clip, i) => {
    const part = join(dir, `${scenario.id}-${i}.mp4`);
    run(['-i', clip, '-vf', FIT, ...H264, part]);
    return part;
  });
  if (parts.length === 1) return parts[0]!;
  return concat(parts, out);
}

function concat(parts: string[], out: string): string {
  const list = `${out}.txt`;
  writeFileSync(list, parts.map((p) => `file '${p.replace(/\\/g, '/')}'`).join('\n'));
  run(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', out]);
  return out;
}

const filesIn = (dir: string): string[] =>
  existsSync(dir)
    ? readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => join(e.parentPath, e.name))
    : [];

export function compose(outputDir: string): void {
  const resultsFile = join(outputDir, 'results', 'record.json');
  const results: ScenarioResult[] = existsSync(resultsFile)
    ? (JSON.parse(readFileSync(resultsFile, 'utf8')) as ScenarioResult[])
    : [];
  const runResults: ScenarioResult[] = existsSync(join(outputDir, 'results', 'run.json'))
    ? (JSON.parse(readFileSync(join(outputDir, 'results', 'run.json'), 'utf8')) as ScenarioResult[])
    : [];
  const passed = results.filter(
    (r) => r.status === 'passed' && r.clips.every((c) => existsSync(c)),
  );
  const videosDir = join(outputDir, 'video');
  mkdirSync(videosDir, { recursive: true });
  const ffmpeg = ffmpegVersion();
  if (ffmpeg) mkdirSync(join(outputDir, 'segments'), { recursive: true });

  const wanted: { file: string; ids: string[] }[] = [
    { file: 'ticketify-demo.mp4', ids: results.map((r) => r.id) },
    { file: 'ticketify-booking-demo.mp4', ids: ['01', '02'] },
    { file: 'ticketify-concurrency-demo.mp4', ids: ['03'] },
    { file: 'ticketify-lifecycle-demo.mp4', ids: ['04'] },
  ];
  const segments = new Map<string, string>();
  const videos: VideoEntry[] = wanted.map(({ file, ids }) => {
    const scenarios = results.filter((r) => ids.some((id) => r.id.startsWith(id)));
    const failed = scenarios.filter((r) => !passed.includes(r)).map((r) => `${r.id} ${r.status}`);
    const entry: VideoEntry = {
      file: join('video', file),
      status: 'skipped',
      scenarios: scenarios.map((r) => r.id),
    };
    if (scenarios.length === 0) return { ...entry, reason: 'no recorded scenario' };
    // The main video never hides a failure; a clip needs every scenario it shows to have passed.
    if (failed.length > 0)
      return { ...entry, reason: `not every scenario passed: ${failed.join(', ')}` };
    if (!ffmpeg) {
      return {
        ...entry,
        status: 'blocked',
        reason:
          'ffmpeg (with libx264) is not on PATH: install it, then run pnpm demo:compose. The WebM clips are in clips/.',
      };
    }
    const segs = scenarios.map((r) => {
      if (!segments.has(r.id)) segments.set(r.id, segment(r, join(outputDir, 'segments')));
      return segments.get(r.id)!;
    });
    const out = join(videosDir, file);
    if (segs.length === 1) run(['-i', segs[0]!, '-c', 'copy', '-movflags', '+faststart', out]);
    else concat(segs, out);
    return { ...entry, status: 'generated', seconds: seconds(out) };
  });

  const artifact = (path: string, kind: Artifact['kind'], scenario?: string): Artifact => {
    const bytes = existsSync(path) ? statSync(path).size : 0;
    return {
      path: relative(outputDir, path).replace(/\\/g, '/'),
      kind,
      scenario,
      bytes,
      ok: bytes > 0,
    };
  };
  const artifacts: Artifact[] = [
    ...videos
      .filter((v) => v.status === 'generated')
      .map((v) => artifact(join(outputDir, v.file), 'video')),
    ...results.flatMap((r) => r.clips.map((c) => artifact(c, 'clip', r.id))),
    ...filesIn(join(outputDir, 'screenshots')).map((f) => artifact(f, 'screenshot')),
    ...filesIn(join(outputDir, 'logs')).map((f) => artifact(f, 'log')),
    ...filesIn(join(outputDir, 'results')).map((f) => artifact(f, 'results')),
  ];

  const manifest = {
    generatedAt: new Date().toISOString(),
    ffmpeg: ffmpeg ?? 'not found',
    scenarios: {
      record: results.map(({ clips: _clips, ...r }) => r),
      run: runResults.map(({ clips: _clips, ...r }) => r),
    },
    videos,
    artifacts,
  };
  writeFileSync(join(outputDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  for (const v of videos) {
    console.log(
      `video ${v.status.padEnd(9)} ${v.file}${v.seconds ? ` (${v.seconds.toFixed(1)} s)` : ''}${v.reason ? ` — ${v.reason}` : ''}`,
    );
  }
  console.log(`manifest: ${join(outputDir, 'manifest.json')}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  compose(
    resolve(
      process.env.DEMO_OUTPUT_DIR ?? resolve(import.meta.dirname, '../../../artifacts/demo-output'),
    ),
  );
}
