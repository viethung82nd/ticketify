/**
 * Checks what the demo produced (pnpm demo:validate): every artifact in the manifest exists and is
 * not empty, every generated video is there, no scenario failed, no text artifact contains a token
 * or a secret, and the README's demo section points at a real video or a marked placeholder.
 * Plain TypeScript with no local imports, so Node runs it directly.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../../..');
const OUT = resolve(process.env.DEMO_OUTPUT_DIR ?? join(ROOT, 'artifacts/demo-output'));
const problems: string[] = [];
const notes: string[] = [];

interface Manifest {
  scenarios: Record<string, { id: string; title: string; status: string; verified: string[] }[]>;
  videos: { file: string; status: string; reason?: string }[];
  artifacts: { path: string; bytes: number }[];
}

const manifestFile = join(OUT, 'manifest.json');
if (!existsSync(manifestFile)) {
  console.error(`No ${manifestFile}: run pnpm demo:record first.`);
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) as Manifest;

// The latest results of each project: a `run` after the recording is not in the manifest yet.
const latest: Manifest['scenarios'] = { ...manifest.scenarios };
for (const project of ['run', 'record']) {
  const file = join(OUT, 'results', `${project}.json`);
  if (existsSync(file)) {
    latest[project] = JSON.parse(readFileSync(file, 'utf8')) as Manifest['scenarios'][string];
  }
}
for (const [project, list] of Object.entries(latest)) {
  for (const s of list) {
    if (s.status !== 'passed') problems.push(`[${project}] ${s.title}: ${s.status}`);
    else if (s.verified.length === 0)
      problems.push(`[${project}] ${s.title}: passed without a verified fact`);
    else notes.push(`[${project}] ${s.status} ${s.title} (${s.verified.length} checks)`);
  }
}
for (const a of manifest.artifacts) {
  const path = join(OUT, a.path);
  if (!existsSync(path) || statSync(path).size === 0) problems.push(`missing or empty: ${a.path}`);
}
for (const v of manifest.videos) {
  if (v.status === 'generated' && !existsSync(join(OUT, v.file)))
    problems.push(`video missing: ${v.file}`);
  notes.push(`video ${v.status}: ${v.file}${v.reason ? ` (${v.reason})` : ''}`);
}

// Secrets: tokens in any form, the dev .env's secret values, the demo password.
const env = existsSync(join(ROOT, '.env')) ? readFileSync(join(ROOT, '.env'), 'utf8') : '';
const secrets = env
  .split(/\r?\n/)
  .map((line) => /^(\w*(SECRET|TOKEN|PASSWORD|HASH)\w*)=(.+)$/.exec(line.trim()))
  .filter((m): m is RegExpExecArray => m !== null && m[3]!.replace(/["']/g, '').length >= 8)
  .map((m) => ({ name: m[1]!, value: m[3]!.replace(/^["']|["']$/g, '') }));
secrets.push({ name: 'DEMO_PASSWORD', value: process.env.DEMO_PASSWORD ?? 'ticketify-demo-2026' });
const patterns = [/eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/, /Bearer\s+(?!\[redacted\])\S{10,}/];
const textFiles = (dir: string): string[] =>
  existsSync(dir)
    ? readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile() && /\.(log|json|txt|md)$/.test(e.name))
        .map((e) => join(e.parentPath, e.name))
    : [];
for (const file of textFiles(OUT)) {
  const text = readFileSync(file, 'utf8');
  for (const p of patterns) if (p.test(text)) problems.push(`token-like text in ${file}`);
  for (const s of secrets)
    if (text.includes(s.value)) problems.push(`${s.name} value found in ${file}`);
}

// README: a real video link, or the marked placeholder.
const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
if (/youtube\.com\/watch\?v=VIDEO_ID|img\.youtube\.com\/vi\/VIDEO_ID/.test(readme)) {
  problems.push('README links the literal VIDEO_ID: use the marked placeholder or a real video');
} else if (readme.includes('<!-- demo-video: placeholder -->')) {
  notes.push('README: demo video placeholder (marked), no public video claimed');
} else if (!/youtube\.com\/watch\?v=[\w-]{11}|youtu\.be\/[\w-]{11}/.test(readme)) {
  problems.push('README has neither a demo video link nor the marked placeholder');
}

for (const n of notes) console.log(`ok   ${n}`);
for (const p of problems) console.log(`FAIL ${p}`);
console.log(problems.length === 0 ? 'Demo artifacts valid.' : `${problems.length} problem(s).`);
process.exit(problems.length === 0 ? 0 : 1);
