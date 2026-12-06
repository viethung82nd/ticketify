const PHRASES = ['Đặt vé ngay', 'Phim hay mỗi ngày', 'Ticketify cinema', 'Chọn ghế trong vài giây'];

/**
 * The red band under the hero: one line of italic serif sliding left, forever. Decoration only
 * (hidden from screen readers); with reduced motion it simply stands still.
 */
export function MarqueeBand() {
  const line = PHRASES.map((phrase) => `${phrase} · `).join('');
  return (
    <div aria-hidden className="mx-auto max-w-7xl px-4 pt-6 sm:px-6">
      <div className="overflow-hidden rounded-full bg-brand-vivid py-3 text-white">
        <div className="flex w-max animate-[marquee_40s_linear_infinite] font-serif text-xl font-semibold tracking-[0.06em] whitespace-nowrap uppercase italic sm:text-2xl">
          <span className="pr-2">{line.repeat(2)}</span>
          <span className="pr-2">{line.repeat(2)}</span>
        </div>
      </div>
    </div>
  );
}
