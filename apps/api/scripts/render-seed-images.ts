/**
 * Draws the poster (500×750) and backdrop (1280×720) of every seed movie into
 * prisma/seed/images/{slug}-poster.jpg and {slug}-backdrop.jpg. The art is original: a gradient,
 * a simple scene picked by `art.motif`, and the title on the poster. Random details are seeded
 * by the slug, so a re-run draws the same pictures.
 *
 * Run (needs a Chromium; CHROME points at one if Playwright's own is not installed):
 *   pnpm --filter @ticketify/api exec tsx scripts/render-seed-images.ts
 * The JPEGs are committed; the seed only uploads them (prisma/seed/images.ts).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { type ArtMotif, GENRES, MOVIES, type SeedMovie } from '../prisma/seed/data';

const OUT_DIR = join(__dirname, '..', 'prisma', 'seed', 'images');
const POSTER = { width: 500, height: 750 };
const BACKDROP = { width: 1280, height: 720 };
const JPEG_QUALITY = 82;

type Rng = () => number;

/** mulberry32 seeded with a string hash: the same slug always draws the same details. */
function rngFor(seed: string): Rng {
  let h = 1779033703;
  for (const char of seed) h = Math.imul(h ^ char.charCodeAt(0), 3432918353);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Scene {
  w: number;
  h: number;
  /** Background top, background bottom, accent. */
  c: [string, string, string];
  rnd: Rng;
}

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const stars = ({ w, h, rnd }: Scene, n: number, maxY = 0.6) =>
  range(n)
    .map(
      () =>
        `<circle cx="${rnd() * w}" cy="${rnd() * h * maxY}" r="${0.6 + rnd() * 1.6}" fill="#fff" opacity="${0.3 + rnd() * 0.7}"/>`,
    )
    .join('');

/** One drawing per motif, in the scene's own coordinates. */
const MOTIFS: Record<ArtMotif, (s: Scene) => string> = {
  sun: (s) => {
    const { w, h, c } = s;
    const r = Math.min(w, h) * 0.3;
    const cy = h * 0.55;
    const stripes = range(6)
      .map(
        (i) =>
          `<rect x="0" y="${cy + i * r * 0.16}" width="${w}" height="${2 + i * 2.2}" fill="${c[1]}"/>`,
      )
      .join('');
    const waves = range(5)
      .map(
        (i) =>
          `<path d="M0 ${h * 0.7 + i * 26} Q ${w / 4} ${h * 0.68 + i * 26} ${w / 2} ${h * 0.7 + i * 26} T ${w} ${h * 0.7 + i * 26}" stroke="${c[2]}" stroke-opacity="${0.5 - i * 0.08}" stroke-width="3" fill="none"/>`,
      )
      .join('');
    return `<circle cx="${w / 2}" cy="${cy}" r="${r}" fill="${c[2]}"/>${stripes}<rect x="0" y="${h * 0.66}" width="${w}" height="${h * 0.34}" fill="${c[1]}" opacity="0.85"/>${waves}`;
  },
  meteors: (s) => {
    const { w, h, c, rnd } = s;
    const streaks = range(7)
      .map(() => {
        const x = rnd() * w * 1.1;
        const y = rnd() * h * 0.55;
        const len = 80 + rnd() * 160;
        return `<line x1="${x}" y1="${y}" x2="${x - len}" y2="${y - len * 0.55}" stroke="url(#tail)" stroke-width="${2 + rnd() * 3}" stroke-linecap="round"/><circle cx="${x}" cy="${y}" r="3.5" fill="#fff"/>`;
      })
      .join('');
    return `<defs><linearGradient id="tail" x1="1" y1="1" x2="0" y2="0"><stop offset="0" stop-color="${c[2]}"/><stop offset="1" stop-color="${c[2]}" stop-opacity="0"/></linearGradient></defs>${stars(s, 140, 1)}${streaks}<circle cx="${w / 2}" cy="${h * 1.55}" r="${h * 0.85}" fill="#0a1430" stroke="${c[2]}" stroke-opacity="0.5" stroke-width="3"/>`;
  },
  house: (s) => {
    const { w, h, c } = s;
    const bw = Math.min(w, h) * 0.42;
    const x = w / 2 - bw / 2;
    const y = h * 0.5;
    return `${stars(s, 40, 0.4)}<circle cx="${w * 0.75}" cy="${h * 0.18}" r="${bw * 0.22}" fill="${c[2]}" opacity="0.85"/>
      <rect x="0" y="${h * 0.78}" width="${w}" height="${h * 0.22}" fill="#000" opacity="0.6"/>
      <polygon points="${x - bw * 0.1},${y} ${w / 2},${y - bw * 0.55} ${x + bw * 1.1},${y}" fill="#000"/>
      <rect x="${x}" y="${y}" width="${bw}" height="${h * 0.3}" fill="#000"/>
      <rect x="${x + bw * 0.18}" y="${y + bw * 0.18}" width="${bw * 0.18}" height="${bw * 0.22}" fill="${c[2]}"/>
      <rect x="${x + bw * 0.62}" y="${y + bw * 0.18}" width="${bw * 0.18}" height="${bw * 0.22}" fill="#111"/>
      <rect x="${x + bw * 0.4}" y="${y + bw * 0.5}" width="${bw * 0.2}" height="${h * 0.3 - bw * 0.5}" fill="#111"/>
      <path d="M${w * 0.1} ${h * 0.8} L${w * 0.12} ${h * 0.45} M${w * 0.12} ${h * 0.55} L${w * 0.2} ${h * 0.47} M${w * 0.115} ${h * 0.6} L${w * 0.04} ${h * 0.52}" stroke="#000" stroke-width="6"/>`;
  },
  lighthouse: (s) => {
    const { w, h, c } = s;
    const base = h * 0.78;
    const tx = w * 0.62;
    const tw = Math.min(w, h) * 0.12;
    const tower = h * 0.42;
    const top = base - tower;
    const band = range(3)
      .map(
        (i) =>
          `<rect x="${tx - tw * 0.48}" y="${top + tower * (0.2 + i * 0.25)}" width="${tw * 0.96}" height="${tower * 0.1}" fill="#c8102e"/>`,
      )
      .join('');
    return `${stars(s, 60, 0.45)}
      <polygon points="${tx},${top - 8} ${-w * 0.2},${top - h * 0.25} ${-w * 0.2},${top + h * 0.05}" fill="${c[2]}" opacity="0.22"/>
      <polygon points="${tx},${top - 8} ${w * 1.2},${top - h * 0.2} ${w * 1.2},${top + h * 0.08}" fill="${c[2]}" opacity="0.18"/>
      <ellipse cx="${tx}" cy="${base + 10}" rx="${w * 0.3}" ry="${h * 0.05}" fill="#1b1f24"/>
      <polygon points="${tx - tw / 2},${base} ${tx - tw * 0.35},${top} ${tx + tw * 0.35},${top} ${tx + tw / 2},${base}" fill="#f1f1f1"/>${band}
      <rect x="${tx - tw * 0.4}" y="${top - tw * 0.55}" width="${tw * 0.8}" height="${tw * 0.55}" fill="${c[2]}"/>
      <polygon points="${tx - tw * 0.5},${top - tw * 0.55} ${tx},${top - tw * 1.1} ${tx + tw * 0.5},${top - tw * 0.55}" fill="#222"/>
      <rect x="0" y="${base + 18}" width="${w}" height="${h}" fill="#08121f"/>
      ${range(4)
        .map(
          (i) =>
            `<path d="M0 ${base + 30 + i * 22} Q ${w / 4} ${base + 18 + i * 22} ${w / 2} ${base + 30 + i * 22} T ${w} ${base + 30 + i * 22}" stroke="#5aa9e6" stroke-opacity="0.4" stroke-width="3" fill="none"/>`,
        )
        .join('')}`;
  },
  city: (s) => {
    const { w, h, c, rnd } = s;
    let x = -10;
    const buildings: string[] = [];
    while (x < w) {
      const bw = 30 + rnd() * 60;
      const bh = h * (0.2 + rnd() * 0.45);
      const y = h * 0.82 - bh;
      buildings.push(`<rect x="${x}" y="${y}" width="${bw}" height="${bh + h}" fill="#05050a"/>`);
      for (let wy = y + 10; wy < h * 0.8; wy += 16) {
        for (let wx = x + 6; wx < x + bw - 8; wx += 12) {
          if (rnd() < 0.28)
            buildings.push(
              `<rect x="${wx}" y="${wy}" width="5" height="7" fill="${c[2]}" opacity="${0.5 + rnd() * 0.5}"/>`,
            );
        }
      }
      x += bw + 4;
    }
    return `${stars(s, 30, 0.3)}<circle cx="${w * 0.25}" cy="${h * 0.2}" r="${Math.min(w, h) * 0.08}" fill="${c[2]}" opacity="0.5"/>${buildings.join('')}<rect x="0" y="${h * 0.82}" width="${w}" height="4" fill="${c[2]}" opacity="0.9"/>`;
  },
  clouds: (s) => {
    const { w, h, rnd } = s;
    const puffs = range(9)
      .map(() => {
        const cx = rnd() * w;
        const cy = h * (0.25 + rnd() * 0.6);
        const r = 30 + rnd() * 50;
        return `<g opacity="${0.55 + rnd() * 0.4}" fill="#fff"><circle cx="${cx}" cy="${cy}" r="${r}"/><circle cx="${cx + r * 0.9}" cy="${cy + r * 0.2}" r="${r * 0.75}"/><circle cx="${cx - r * 0.9}" cy="${cy + r * 0.25}" r="${r * 0.7}"/><rect x="${cx - r * 1.5}" y="${cy + r * 0.2}" width="${r * 3.2}" height="${r * 0.7}" rx="${r * 0.35}"/></g>`;
      })
      .join('');
    const px = w * 0.62;
    const py = h * 0.22;
    return `${puffs}<polygon points="${px},${py} ${px + 70},${py + 18} ${px},${py + 30} ${px + 14},${py + 18}" fill="#ff6fa8"/><path d="M${px - 160} ${py + 60} Q ${px - 80} ${py + 10} ${px} ${py + 20}" stroke="#ff6fa8" stroke-width="3" stroke-dasharray="8 10" fill="none"/>`;
  },
  forest: (s) => {
    const { w, h, c, rnd } = s;
    const layer = (y: number, color: string, size: number) =>
      range(Math.ceil(w / (size * 0.6)) + 2)
        .map((i) => {
          const x = i * size * 0.6 - size / 2 + rnd() * size * 0.3;
          const th = size * (1.4 + rnd() * 0.8);
          return `<polygon points="${x},${y} ${x + size / 2},${y - th} ${x + size},${y}" fill="${color}"/>`;
        })
        .join('') + `<rect x="0" y="${y - 1}" width="${w}" height="${h}" fill="${color}"/>`;
    return `<circle cx="${w * 0.7}" cy="${h * 0.28}" r="${Math.min(w, h) * 0.13}" fill="${c[2]}" opacity="0.9"/>
      ${layer(h * 0.62, '#3f6b3a', 70)}<rect x="0" y="${h * 0.55}" width="${w}" height="40" fill="#fff" opacity="0.12"/>
      ${layer(h * 0.74, '#25432a', 90)}${layer(h * 0.88, '#0f1f14', 120)}`;
  },
  planet: (s) => {
    const { w, h, c } = s;
    const r = Math.min(w, h) * 0.3;
    const cx = w * 0.55;
    const cy = h * 0.42;
    return `<defs><radialGradient id="pl" cx="0.35" cy="0.3" r="0.8"><stop offset="0" stop-color="${c[2]}"/><stop offset="1" stop-color="#3a1020"/></radialGradient></defs>${stars(s, 180, 1)}
      <ellipse cx="${cx}" cy="${cy}" rx="${r * 2.4}" ry="${r * 0.9}" fill="none" stroke="#fff" stroke-opacity="0.25" stroke-dasharray="4 10" stroke-width="2"/>
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#pl)"/>
      <ellipse cx="${cx}" cy="${cy}" rx="${r * 1.7}" ry="${r * 0.32}" fill="none" stroke="${c[2]}" stroke-opacity="0.8" stroke-width="7" transform="rotate(-18 ${cx} ${cy})"/>
      <circle cx="${cx - r * 2.1}" cy="${cy + r * 0.5}" r="4" fill="#fff"/>`;
  },
  moon: (s) => {
    const { w, h, c } = s;
    const r = Math.min(w, h) * 0.26;
    const bx = w * 0.32;
    const by = h * 0.52;
    return `${stars(s, 50, 0.5)}<circle cx="${w * 0.58}" cy="${h * 0.34}" r="${r}" fill="${c[2]}"/><circle cx="${w * 0.58}" cy="${h * 0.34}" r="${r * 1.35}" fill="${c[2]}" opacity="0.08"/>
      <path d="M-10 ${h * 0.3} Q ${w * 0.25} ${h * 0.34} ${w * 0.45} ${h * 0.22} M${w * 0.18} ${h * 0.32} Q ${w * 0.22} ${h * 0.2} ${w * 0.3} ${h * 0.14} M${bx} ${h * 0.29} L${bx} ${by - 46}" stroke="#050508" stroke-width="7" fill="none"/>
      <path d="M${bx - 30} ${by} Q ${bx - 28} ${by - 52} ${bx} ${by - 52} Q ${bx + 28} ${by - 52} ${bx + 30} ${by} Z" fill="#050508"/><circle cx="${bx}" cy="${by + 8}" r="8" fill="#050508"/>
      <rect x="0" y="${h * 0.84}" width="${w}" height="${h}" fill="#050508"/>`;
  },
  road: (s) => {
    const { w, h, c } = s;
    const hz = h * 0.5;
    const dashes = range(7)
      .map((i) => {
        const t0 = (i + 0.2) / 7;
        const t1 = (i + 0.6) / 7;
        const y0 = hz + (h - hz) * t0 * t0;
        const y1 = hz + (h - hz) * t1 * t1;
        return `<polygon points="${w / 2 - 2 - t0 * 10},${y0} ${w / 2 + 2 + t0 * 10},${y0} ${w / 2 + 2 + t1 * 10},${y1} ${w / 2 - 2 - t1 * 10},${y1}" fill="${c[2]}"/>`;
      })
      .join('');
    return `<circle cx="${w / 2}" cy="${hz}" r="${Math.min(w, h) * 0.2}" fill="#fff3b0" opacity="0.9"/>
      <path d="M0 ${hz} Q ${w * 0.2} ${hz - 70} ${w * 0.4} ${hz} Q ${w * 0.7} ${hz - 110} ${w} ${hz} L${w} ${h} L0 ${h} Z" fill="${c[1]}" opacity="0.7"/>
      <rect x="0" y="${hz}" width="${w}" height="${h}" fill="${c[1]}"/>
      <polygon points="${w / 2 - 6},${hz} ${w / 2 + 6},${hz} ${w * 0.95},${h} ${w * 0.05},${h}" fill="${c[2]}" opacity="0.92"/>
      <polygon points="${w / 2 - 4},${hz} ${w / 2 + 4},${hz} ${w * 0.88},${h} ${w * 0.12},${h}" fill="#1d1f2e"/>${dashes}`;
  },
  steam: (s) => {
    const { w, h, c } = s;
    const cx = w / 2;
    const cy = h * 0.66;
    const r = Math.min(w, h) * 0.26;
    const steam = range(3)
      .map(
        (i) =>
          `<path d="M${cx - r * 0.4 + i * r * 0.4} ${cy - 20} c -30 -50 30 -80 0 -130 s 30 -80 0 -130" stroke="#fff" stroke-opacity="0.55" stroke-width="9" stroke-linecap="round" fill="none"/>`,
      )
      .join('');
    return `${steam}<rect x="0" y="${cy + r * 0.62}" width="${w}" height="${h}" fill="#3a1a0c"/>
      <path d="M${cx - r} ${cy} A ${r} ${r * 0.75} 0 0 0 ${cx + r} ${cy} Z" fill="${c[2]}"/>
      <ellipse cx="${cx}" cy="${cy}" rx="${r}" ry="${r * 0.18}" fill="#7a3b1c"/>
      <rect x="${cx - r * 0.35}" y="${cy + r * 0.6}" width="${r * 0.7}" height="${r * 0.12}" rx="6" fill="${c[2]}"/>
      <line x1="${cx + r * 0.3}" y1="${cy - r * 0.05}" x2="${cx + r * 1.3}" y2="${cy - r * 0.9}" stroke="#c98b4a" stroke-width="7" stroke-linecap="round"/>
      <line x1="${cx + r * 0.45}" y1="${cy - r * 0.02}" x2="${cx + r * 1.42}" y2="${cy - r * 0.8}" stroke="#c98b4a" stroke-width="7" stroke-linecap="round"/>`;
  },
  origami: (s) => {
    const { w, h, c, rnd } = s;
    const cx = w * 0.52;
    const cy = h * 0.42;
    const k = Math.min(w, h) / 500;
    const pt = (x: number, y: number) => `${cx + x * k},${cy + y * k}`;
    const confetti = range(18)
      .map(() => {
        const x = rnd() * w;
        const y = rnd() * h * 0.8;
        const z = 10 + rnd() * 20;
        return `<polygon points="${x},${y} ${x + z},${y + z * 0.4} ${x + z * 0.2},${y + z}" fill="${rnd() < 0.5 ? c[2] : '#ffffff'}" opacity="0.8"/>`;
      })
      .join('');
    return `${confetti}
      <polygon points="${pt(-170, 30)} ${pt(0, 0)} ${pt(-20, 70)}" fill="#ffffff"/>
      <polygon points="${pt(0, 0)} ${pt(170, -120)} ${pt(40, 60)}" fill="#f1f1f1"/>
      <polygon points="${pt(0, 0)} ${pt(40, 60)} ${pt(-20, 70)}" fill="#d9d9d9"/>
      <polygon points="${pt(-20, 70)} ${pt(40, 60)} ${pt(10, 140)}" fill="${c[2]}"/>
      <polygon points="${pt(40, 60)} ${pt(120, 40)} ${pt(90, -10)}" fill="#ffffff"/>
      <polygon points="${pt(-170, 30)} ${pt(-220, -40)} ${pt(-150, 10)}" fill="${c[2]}"/>`;
  },
  sea: (s) => {
    const { w, h, c, rnd } = s;
    const rays = range(5)
      .map(
        (i) =>
          `<polygon points="${w * (0.1 + i * 0.2)},0 ${w * (0.16 + i * 0.2)},0 ${w * (0.3 + i * 0.2)},${h * 0.8} ${w * (0.2 + i * 0.2)},${h * 0.8}" fill="#fff" opacity="0.06"/>`,
      )
      .join('');
    const bubbles = range(26)
      .map(
        () =>
          `<circle cx="${rnd() * w}" cy="${rnd() * h * 0.8}" r="${2 + rnd() * 7}" fill="none" stroke="#fff" stroke-opacity="0.5" stroke-width="2"/>`,
      )
      .join('');
    const corals = range(7)
      .map((i) => {
        const x = (i + 0.5) * (w / 7) + (rnd() - 0.5) * 30;
        const ht = h * (0.12 + rnd() * 0.16);
        return `<path d="M${x} ${h} L${x} ${h - ht} M${x} ${h - ht * 0.5} Q ${x - 30} ${h - ht * 0.7} ${x - 28} ${h - ht * 1.05} M${x} ${h - ht * 0.35} Q ${x + 34} ${h - ht * 0.5} ${x + 30} ${h - ht * 0.9}" stroke="${c[2]}" stroke-width="${10 + rnd() * 6}" stroke-linecap="round" fill="none"/>`;
      })
      .join('');
    const fish = range(5)
      .map(() => {
        const x = rnd() * w;
        const y = h * (0.25 + rnd() * 0.4);
        const z = 14 + rnd() * 14;
        return `<g fill="${c[2]}"><ellipse cx="${x}" cy="${y}" rx="${z}" ry="${z * 0.55}"/><polygon points="${x + z * 0.8},${y} ${x + z * 1.6},${y - z * 0.5} ${x + z * 1.6},${y + z * 0.5}"/></g><circle cx="${x - z * 0.5}" cy="${y - 2}" r="2.5" fill="#012"/>`;
      })
      .join('');
    return `${rays}${bubbles}${fish}<path d="M0 ${h * 0.9} Q ${w * 0.3} ${h * 0.84} ${w * 0.6} ${h * 0.9} T ${w} ${h * 0.88} L ${w} ${h} L0 ${h} Z" fill="#e8d6a0" opacity="0.5"/>${corals}`;
  },
  snow: (s) => {
    const { w, h, c, rnd } = s;
    const flakes = range(160)
      .map(
        () =>
          `<circle cx="${rnd() * w}" cy="${rnd() * h}" r="${1 + rnd() * 3}" fill="#fff" opacity="${0.4 + rnd() * 0.6}"/>`,
      )
      .join('');
    const ew = Math.min(w, h) * 0.42;
    const ex = w / 2 - ew / 2;
    const ey = h * 0.38;
    return `<polygon points="0,${h * 0.7} ${w * 0.25},${h * 0.42} ${w * 0.45},${h * 0.66} ${w * 0.7},${h * 0.36} ${w},${h * 0.62} ${w},${h} 0,${h}" fill="#e9f1fb"/>
      <polygon points="0,${h * 0.82} ${w * 0.35},${h * 0.6} ${w * 0.6},${h * 0.8} ${w},${h * 0.66} ${w},${h} 0,${h}" fill="#c3d5ea"/>
      <g transform="rotate(-8 ${w / 2} ${ey + ew * 0.32})"><rect x="${ex}" y="${ey}" width="${ew}" height="${ew * 0.64}" rx="6" fill="${c[2]}" stroke="#2d3e5e" stroke-width="4"/>
      <polyline points="${ex},${ey} ${w / 2},${ey + ew * 0.36} ${ex + ew},${ey}" fill="none" stroke="#2d3e5e" stroke-width="4"/>
      <rect x="${ex + ew * 0.74}" y="${ey + ew * 0.08}" width="${ew * 0.16}" height="${ew * 0.18}" fill="#c1121f"/></g>${flakes}`;
  },
  lanterns: (s) => {
    const { w, h, c, rnd } = s;
    const n = Math.max(4, Math.round(w / 140));
    const lanterns = range(n)
      .map((i) => {
        const x = (i + 0.5) * (w / n);
        const len = h * (0.12 + rnd() * 0.22);
        const r = 34 + rnd() * 22;
        return `<line x1="${x}" y1="0" x2="${x}" y2="${len}" stroke="${c[2]}" stroke-width="2"/>
          <rect x="${x - r * 0.4}" y="${len - 4}" width="${r * 0.8}" height="10" fill="${c[2]}"/>
          <ellipse cx="${x}" cy="${len + r * 0.8}" rx="${r}" ry="${r * 0.85}" fill="#e3242b" stroke="${c[2]}" stroke-width="3"/>
          <ellipse cx="${x}" cy="${len + r * 0.8}" rx="${r * 0.45}" ry="${r * 0.85}" fill="none" stroke="${c[2]}" stroke-opacity="0.6" stroke-width="2"/>
          <rect x="${x - r * 0.4}" y="${len + r * 1.55}" width="${r * 0.8}" height="10" fill="${c[2]}"/>
          <line x1="${x}" y1="${len + r * 1.7}" x2="${x}" y2="${len + r * 2.3}" stroke="${c[2]}" stroke-width="3"/>`;
      })
      .join('');
    const blossoms = range(40)
      .map(() => {
        const x = rnd() * w;
        const y = h * (0.45 + rnd() * 0.5);
        return `<circle cx="${x}" cy="${y}" r="${4 + rnd() * 5}" fill="#ffb3c6" opacity="${0.5 + rnd() * 0.5}"/>`;
      })
      .join('');
    return `${lanterns}<path d="M${-20} ${h * 0.95} Q ${w * 0.3} ${h * 0.7} ${w * 0.55} ${h * 0.62} M${w * 0.3} ${h * 0.76} Q ${w * 0.38} ${h * 0.6} ${w * 0.32} ${h * 0.52}" stroke="#3b1b12" stroke-width="8" fill="none"/>${blossoms}`;
  },
};

function scene(movie: SeedMovie, size: { width: number; height: number }, kind: string): string {
  const [top, bottom] = movie.art.colors;
  const s: Scene = {
    w: size.width,
    h: size.height,
    c: movie.art.colors,
    rnd: rngFor(`${movie.slug}:${kind}`),
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s.w}" height="${s.h}" viewBox="0 0 ${s.w} ${s.h}">
    <defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>
    <radialGradient id="vignette" cx="0.5" cy="0.45" r="0.75"><stop offset="0.6" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.45"/></radialGradient></defs>
    <rect width="100%" height="100%" fill="url(#bg)"/>${MOTIFS[movie.art.motif](s)}<rect width="100%" height="100%" fill="url(#vignette)"/></svg>`;
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const genreNames = (movie: SeedMovie) =>
  movie.genres.map((slug) => GENRES.find((g) => g.slug === slug)?.name ?? slug).join(' · ');

function posterHtml(movie: SeedMovie): string {
  const { width, height } = POSTER;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    body{margin:0;width:${width}px;height:${height}px;position:relative;overflow:hidden;font-family:"Segoe UI","Noto Sans","Helvetica Neue",Arial,sans-serif}
    .shade{position:absolute;inset:auto 0 0 0;height:52%;background:linear-gradient(to top,rgba(0,0,0,.88),rgba(0,0,0,.55) 55%,transparent)}
    .text{position:absolute;left:34px;right:34px;bottom:38px;color:#fff}
    .genres{font-size:14px;letter-spacing:.22em;text-transform:uppercase;opacity:.85;font-weight:600}
    h1{margin:10px 0 0;font-size:${movie.title.length > 18 ? 46 : 56}px;line-height:1.04;font-weight:900;text-transform:uppercase;text-shadow:0 3px 18px rgba(0,0,0,.6)}
    .original{margin-top:10px;font-size:20px;font-style:italic;opacity:.9}
    .bar{margin-top:16px;width:64px;height:4px;border-radius:2px;background:${movie.art.colors[2]}}
  </style></head><body>${scene(movie, POSTER, 'poster')}<div class="shade"></div>
  <div class="text"><div class="genres">${escapeHtml(genreNames(movie))}</div><h1>${escapeHtml(movie.title)}</h1>
  ${movie.originalTitle ? `<div class="original">${escapeHtml(movie.originalTitle)}</div>` : ''}<div class="bar"></div></div></body></html>`;
}

function backdropHtml(movie: SeedMovie): string {
  const { width, height } = BACKDROP;
  return `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;width:${width}px;height:${height}px;overflow:hidden}</style></head><body>${scene(movie, BACKDROP, 'backdrop')}</body></html>`;
}

async function main(): Promise<void> {
  mkdirSync(OUT_DIR, { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
  try {
    const page = await browser.newPage();
    for (const movie of MOVIES) {
      await page.setViewportSize(POSTER);
      await page.setContent(posterHtml(movie));
      await page.screenshot({
        path: join(OUT_DIR, `${movie.slug}-poster.jpg`),
        type: 'jpeg',
        quality: JPEG_QUALITY,
      });
      await page.setViewportSize(BACKDROP);
      await page.setContent(backdropHtml(movie));
      await page.screenshot({
        path: join(OUT_DIR, `${movie.slug}-backdrop.jpg`),
        type: 'jpeg',
        quality: JPEG_QUALITY,
      });
      console.log(`drew ${movie.slug}`);
    }
  } finally {
    await browser.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
