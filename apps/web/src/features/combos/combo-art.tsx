import type { Combo } from '@ticketify/shared';
import { artOf, isCaramel } from './categories';

const INDIGO = '#3e3a78';
const SKY = '#8db9f0';
const SKY_PALE = '#d5e5fb';
const PEACH = '#f5b69e';

const PUFFS: [number, number, number][] = [
  [29, 40, 8],
  [70, 40, 7.5],
  [38, 32, 9],
  [61, 32, 9],
  [50, 27, 10],
  [43, 41, 8],
  [57, 41, 8],
  [50, 36, 7],
];

function Popcorn({ caramel }: { caramel: boolean }) {
  const [fill, edge] = caramel ? ['#f4c46b', '#d99a2b'] : ['#fff7e3', '#e9d3a2'];
  return (
    <g>
      {PUFFS.map(([cx, cy, r]) => (
        <circle
          key={`${cx}-${cy}`}
          cx={cx}
          cy={cy}
          r={r}
          fill={fill}
          stroke={edge}
          strokeWidth="1.5"
        />
      ))}
      {/* Striped bucket: five stripes from the rim (22→74) to the base (29→67). */}
      {[0, 1, 2, 3, 4].map((i) => (
        <path
          key={i}
          d={`M${22 + 10.4 * i} 46 L${22 + 10.4 * (i + 1)} 46 L${29 + 7.6 * (i + 1)} 90 L${29 + 7.6 * i} 90 Z`}
          fill={i % 2 === 0 ? PEACH : '#ffffff'}
        />
      ))}
      <rect x="19" y="42" width="58" height="7" rx="3.5" fill={INDIGO} />
    </g>
  );
}

function Cup() {
  return (
    <g>
      <line x1="55" y1="27" x2="63" y2="6" stroke={PEACH} strokeWidth="5" strokeLinecap="round" />
      <path d="M31 29 Q48 17 65 29 Z" fill="#ffffff" />
      <path d="M30 33 L66 33 L61 90 L35 90 Z" fill={SKY} />
      <path d="M32.6 52 L63.4 52 L62 68 L34 68 Z" fill="#ffffff" />
      <circle cx="48" cy="60" r="4.5" fill={PEACH} />
      <path d="M35 38 L38.5 38 L37 84 L34 84 Z" fill="#ffffff" opacity="0.4" />
      <rect x="27" y="27" width="42" height="7" rx="3.5" fill={INDIGO} />
    </g>
  );
}

function Bottle() {
  return (
    <g>
      <path d="M42 17 L54 17 L57 27 L39 27 Z" fill={SKY_PALE} stroke={SKY} strokeWidth="2" />
      <rect
        x="33"
        y="26"
        width="30"
        height="64"
        rx="10"
        fill={SKY_PALE}
        stroke={SKY}
        strokeWidth="2"
      />
      <rect x="36" y="42" width="24" height="45" rx="7" fill={SKY} opacity="0.75" />
      <rect x="34" y="52" width="28" height="15" fill={PEACH} />
      <rect x="38" y="30" width="3.5" height="52" rx="1.75" fill="#ffffff" opacity="0.7" />
      <rect x="41" y="8" width="14" height="10" rx="2.5" fill={INDIGO} />
    </g>
  );
}

const CRIMP_TOP = [26, 30, 34, 38, 42, 46, 50, 54, 58, 62, 66, 70]
  .map((x, i) => `L${x} ${i % 2 === 0 ? 18 : 12}`)
  .join(' ');
const CRIMP_BOTTOM = [66, 62, 58, 54, 50, 46, 42, 38, 34, 30, 26]
  .map((x, i) => `L${x} ${i % 2 === 0 ? 88 : 82}`)
  .join(' ');

function Chips() {
  return (
    <g>
      <path
        d={`M26 18 ${CRIMP_TOP} L70 18 Q74 50 70 82 ${CRIMP_BOTTOM} Q22 50 26 18 Z`}
        fill={PEACH}
      />
      <path d="M26.6 26 L69.4 26 L70 32 L26 32 Z" fill={INDIGO} />
      <circle cx="48" cy="56" r="15" fill="#ffffff" />
      {(
        [
          [44, 52, -20],
          [53, 56, 25],
          [46, 61, 5],
        ] as const
      ).map(([cx, cy, turn]) => (
        <ellipse
          key={`${cx}-${cy}`}
          cx={cx}
          cy={cy}
          rx="7"
          ry="4.5"
          transform={`rotate(${turn} ${cx} ${cy})`}
          fill="#f4c46b"
          stroke="#d99a2b"
          strokeWidth="1.2"
        />
      ))}
    </g>
  );
}

/** The item's drawn picture, chosen by `artOf` (decorative: its name is printed next to it). */
export function ComboArt({
  combo,
  className,
}: {
  combo: Pick<Combo, 'name' | 'description' | 'category'>;
  className?: string;
}) {
  const kind = artOf(combo);
  const caramel = isCaramel(combo);
  return (
    <svg viewBox="0 0 96 96" aria-hidden focusable="false" className={className}>
      {kind === 'combo' ? (
        <>
          <g transform="translate(30 16) scale(0.8)">
            <Cup />
          </g>
          <g transform="translate(-8 16) scale(0.8)">
            <Popcorn caramel={caramel} />
          </g>
        </>
      ) : kind === 'popcorn' ? (
        <Popcorn caramel={caramel} />
      ) : kind === 'soda' ? (
        <Cup />
      ) : kind === 'water' ? (
        <Bottle />
      ) : (
        <Chips />
      )}
    </svg>
  );
}
