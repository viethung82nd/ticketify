import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, type RouteObject, RouterProvider, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  blockOf,
  ScheduleGrid,
  ScheduleList,
  tooCloseOf,
} from '@/features/cinema-ops/schedule-grid';
import { retime, type Draft } from '@/features/cinema-ops/bulk-schedule';
import { router } from '@/router';
import { ManagerScheduleOpsPage } from './schedule-ops-page';

// Only the HTTP client is fake: the page, the grid and the shared schemas run for real.
const { get, post, patch } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock('@/lib/api-client', () => ({
  apiClient: { get, post, patch, put: vi.fn(), delete: vi.fn() },
}));

const CINEMA = '11111111-1111-4111-8111-111111111111';
const ROOM_A = '22222222-2222-4222-8222-222222222221';
const ROOM_B = '22222222-2222-4222-8222-222222222222';
const MOVIE = '33333333-3333-4333-8333-333333333333';
const DATE = '2030-01-15';
// Cinema time is UTC+7: 09:00 there is 02:00Z.
const at = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(2030, 0, 15, h! - 7, m)).toISOString();
};
const plus = (iso: string, min: number) => new Date(Date.parse(iso) + min * 60_000).toISOString();

const cinemaRef = { id: CINEMA, code: 'C1', name: 'Rạp Test' };
const room = (id: string, name: string) => ({
  id,
  cinema: cinemaRef,
  name,
  rows: 10,
  cols: 10,
  format: 'F2D',
  status: 'ACTIVE',
  statusReason: null,
  statusUntil: null,
  seatCount: 100,
  activeSeatCount: 100,
  createdAt: at('00:00'),
  updatedAt: at('00:00'),
});

/** 120-minute film, 15 ads, 15 cleaning. */
function show(id: string, roomId: string, roomName: string, start: string, sold = 0) {
  const startsAt = at(start);
  return {
    id,
    movie: {
      id: MOVIE,
      title: 'Một bộ phim có tên rất dài',
      slug: 'phim',
      duration: 120,
      ageRating: 'P',
    },
    cinema: cinemaRef,
    room: { id: roomId, name: roomName, format: 'F2D' },
    startsAt,
    endsAt: plus(startsAt, 150),
    adsMinutes: 15,
    filmStartsAt: plus(startsAt, 15),
    status: 'SCHEDULED',
    isSpecial: false,
    audio: 'SUBTITLED',
    seatCount: 100,
    soldCount: sold,
    heldCount: 0,
    createdAt: startsAt,
    occupancyRate: sold / 100,
    highDemand: sold > 80,
    additional: null,
  };
}

const FREE = '44444444-4444-4444-8444-444444444441';
const NEAR = '44444444-4444-4444-8444-444444444442';
const BOOKED = '44444444-4444-4444-8444-444444444443';
const shows = [
  show(FREE, ROOM_A, 'Phòng 1', '09:00'),
  show(NEAR, ROOM_B, 'Phòng 2', '09:05'),
  show(BOOKED, ROOM_A, 'Phòng 1', '14:00', 12),
];

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  patch.mockReset();
  get.mockImplementation((url: string) =>
    Promise.resolve({
      data: url.endsWith('/rooms') ? [room(ROOM_A, 'Phòng 1'), room(ROOM_B, 'Phòng 2')] : shows,
    }),
  );
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const memory = createMemoryRouter(
    [{ path: '/manager/cinemas/:cinemaId/schedule', element: <ManagerScheduleOpsPage /> }],
    { initialEntries: [`/manager/cinemas/${CINEMA}/schedule?date=${DATE}`] },
  );
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={memory} />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

const gridProps = {
  date: DATE,
  pxPerMin: 1,
  rooms: [{ id: ROOM_A, name: 'Phòng 1', seats: 100 }],
  close: new Map(),
  selected: null,
  highlight: null,
  now: Date.parse('2020-01-01T00:00:00Z'),
  onSelect: () => {},
};

describe('schedule grid', () => {
  it('places a showtime by its ads start and sizes it ads + film + cleaning', () => {
    const block = blockOf(show(FREE, ROOM_A, 'Phòng 1', '09:00') as never);
    render(<ScheduleGrid {...gridProps} blocks={[block]} />);
    const button = screen.getByRole('button', { name: /09:00–11:30, Phòng 1/ });
    const box = button.parentElement!;
    // 1 px a minute from 08:00: 60 min down, 150 min tall.
    expect(box.style.top).toBe('60px');
    expect(box.style.height).toBe('150px');
    const [ads, film] = [...button.children] as HTMLElement[];
    expect([ads!.style.height, film!.style.height]).toEqual(['15px', '120px']);
    // Hover / focus details.
    expect(screen.getByRole('tooltip', { hidden: true })).toHaveTextContent(
      /Quảng cáo \(giờ in vé\)09:00Phim chính09:15Kết thúc phim11:15Phòng sẵn sàng11:30Vé đã bán0\/100 vé/,
    );
    // The block itself: time, title, counts; no percent, no bar.
    expect(button).toHaveTextContent(/^09:00–11:30Một bộ phim có tên rất dài0\/100 vé$/);
  });

  it('tells unsold, selling and nearly full apart, with the counts written, and marks booked and past', () => {
    const blocks = [
      blockOf(show(FREE, ROOM_A, 'Phòng 1', '09:00', 0) as never),
      blockOf(show(NEAR, ROOM_A, 'Phòng 1', '12:00', 10) as never),
      blockOf(show(BOOKED, ROOM_A, 'Phòng 1', '15:00', 85) as never),
    ];
    render(<ScheduleGrid {...gridProps} blocks={blocks} now={Date.parse(at('11:40'))} />);
    const film = (name: RegExp) =>
      (screen.getByRole('button', { name }).children[1] as HTMLElement).className;
    expect(new Set([film(/09:00/), film(/12:00/), film(/15:00/)]).size).toBe(3);
    // A past one fades its background, not its text.
    const past = screen.getByRole('button', { name: /09:00.*0\/100 vé, đã chiếu xong/ });
    expect(past.children[1]).toHaveClass('opacity-35');
    expect(past).not.toHaveClass('opacity-70');
    const booked = screen.getByRole('button', { name: /12:00.*10\/100 vé, có khách đặt/ });
    expect(booked).toHaveClass('border-l-4');
    expect(booked).toHaveTextContent('Có khách đặt');
    expect(screen.getByTestId('now-line')).toBeInTheDocument();
  });

  it('a short block leaves lines out instead of cutting them', () => {
    const block = blockOf(show(BOOKED, ROOM_A, 'Phòng 1', '09:00', 12) as never);
    // 150 minutes at 0.4 px: 60 px, three lines.
    render(<ScheduleGrid {...gridProps} pxPerMin={0.4} blocks={[block]} />);
    const button = screen.getByRole('button', { name: /09:00–11:30/ });
    expect(button).toHaveTextContent(/^09:00–11:30Một bộ phim có tên rất dài12\/100 vé$/);
    expect(button.querySelector('.line-clamp-2')).toBeNull();
  });

  it('the list shows the free time between showtimes of a room', () => {
    render(
      <ScheduleList
        {...gridProps}
        blocks={[
          blockOf(show(FREE, ROOM_A, 'Phòng 1', '09:00') as never),
          blockOf(show(NEAR, ROOM_A, 'Phòng 1', '12:00') as never),
        ]}
      />,
    );
    expect(screen.getByText('Trống 30 phút')).toBeInTheDocument();
  });

  it('an old showtime without ads in its stored end never draws past it', () => {
    const old = { ...show(FREE, ROOM_A, 'Phòng 1', '09:00'), endsAt: plus(at('09:00'), 135) };
    expect(blockOf(old as never).filmEndsAt).toBe(old.endsAt);
  });

  it('warns about starts less than 10 minutes apart in different rooms only', () => {
    const close = tooCloseOf(shows.map((s) => blockOf(s as never)));
    expect([...close.keys()].sort()).toEqual([FREE, NEAR].sort());
    const sameRoom = tooCloseOf([
      blockOf(show(FREE, ROOM_A, 'Phòng 1', '09:00') as never),
      blockOf(show(NEAR, ROOM_A, 'Phòng 1', '09:05') as never),
    ]);
    expect(sameRoom.size).toBe(0);
  });

  it('a start moved in the preview keeps the cycle and drops the old issues', () => {
    const draft = {
      request: { adsMinutes: 15, cleanupMinutes: 15 },
      plan: { movie: { duration: 120 } },
      items: [{ key: 1, startsAt: at('09:00'), issues: [{ code: 'TOO_CLOSE', with: [] }] }],
    } as unknown as Draft;
    const [item] = retime(draft, 1, '10:00').items;
    expect(item).toMatchObject({
      startsAt: at('10:00'),
      filmStartsAt: at('10:15'),
      filmEndsAt: at('12:15'),
      endsAt: at('12:30'),
      issues: [],
      edited: true,
    });
  });
});

describe('Điều phối lịch page', () => {
  it('opens a showtime in a drawer with its times, saves a move, and Esc closes it', async () => {
    const user = renderPage();
    await user.click(await screen.findByRole('button', { name: /09:00–11:30, Phòng 1/ }));
    const drawer = screen.getByRole('dialog', { name: 'Một bộ phim có tên rất dài' });
    expect(within(drawer).getByText('09:15–11:15')).toBeInTheDocument();
    expect(within(drawer).getByText(/Bắt đầu cách dưới 10 phút với: 09:05/)).toBeInTheDocument();

    patch.mockResolvedValue({ data: shows[0] });
    await user.clear(within(drawer).getByLabelText('Giờ bắt đầu mới'));
    await user.type(within(drawer).getByLabelText('Giờ bắt đầu mới'), '09:30');
    await user.selectOptions(within(drawer).getByLabelText('Ngôn ngữ'), 'DUBBED');
    await user.click(within(drawer).getByRole('button', { name: 'Lưu' }));
    expect(patch).toHaveBeenCalledWith(`/manager/cinemas/${CINEMA}/showtimes/${FREE}`, {
      startsAt: `${DATE}T09:30:00+07:00`,
      audio: 'DUBBED',
    });

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('reaches a showtime with the keyboard', async () => {
    const user = renderPage();
    const block = await screen.findByRole('button', { name: /09:05–11:35, Phòng 2/ });
    block.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('marks the two close starts on the grid', async () => {
    renderPage();
    expect(
      await screen.findByRole('button', {
        name: /09:05–11:35, Phòng 2.*bắt đầu quá gần phòng khác/,
      }),
    ).toBeInTheDocument();
  });

  it('a booked showtime cannot be moved in time but can change room (UC-M02)', async () => {
    const user = renderPage();
    await user.click(await screen.findByRole('button', { name: /14:00–16:30, Phòng 1/ }));
    const drawer = screen.getByRole('dialog');
    expect(within(drawer).getByLabelText('Giờ bắt đầu mới')).toBeDisabled();
    expect(within(drawer).getByRole('note')).toHaveTextContent(/Đã có khách đặt \(12 vé đã bán/);
    expect(within(drawer).queryByRole('button', { name: 'Lưu' })).not.toBeInTheDocument();

    post.mockResolvedValue({
      data: { showtime: shows[2], remappedSeats: 12, notifiedBookings: 4 },
    });
    await user.selectOptions(within(drawer).getByLabelText('Phòng mới'), ROOM_B);
    await user.click(within(drawer).getByRole('button', { name: 'Đổi' }));
    expect(post).toHaveBeenCalledWith(`/manager/cinemas/${CINEMA}/showtimes/${BOOKED}/reassign`, {
      roomId: ROOM_B,
    });
  });

  it('bulk is the main action; single create and copy sit beside it; copy opens a form', async () => {
    const user = renderPage();
    expect(await screen.findByRole('link', { name: /Tạo suất lẻ/ })).toHaveAttribute(
      'href',
      `/manager/cinemas/${CINEMA}/schedule/new?date=${DATE}`,
    );
    expect(screen.getByRole('button', { name: /Tạo hàng loạt/ })).toHaveAttribute(
      'data-variant',
      'default',
    );
    await user.click(screen.getByRole('button', { name: /Sao chép lịch/ }));
    const drawer = screen.getByRole('dialog', { name: 'Sao chép lịch' });
    expect(within(drawer).getByLabelText('Sao chép lịch của ngày')).toHaveValue('15/01/2030');
    expect(within(drawer).getByRole('button', { name: 'Tạo suất' })).toBeDisabled();
    expect(within(drawer).getByText(/Bấm "Xem trước"/)).toBeInTheDocument();
  });

  it('a hint highlights the showtimes it is about', async () => {
    const user = renderPage();
    await user.click(await screen.findByRole('button', { name: /1 gợi ý điều phối/ }));
    const hint = await screen.findByRole('button', { name: /2 suất chưa bán vé/ });
    await user.click(hint);
    expect(screen.getByRole('button', { name: /14:00–16:30, Phòng 1/ }).children[1]).toHaveClass(
      'opacity-35',
    );
    expect(screen.getByRole('button', { name: /09:00–11:30, Phòng 1/ })).toHaveClass(
      'ring-amber-400',
    );
  });
});

describe('old "Suất chiếu" links', () => {
  const routes = router.routes.flatMap(function walk(r): RouteObject[] {
    return [r, ...(r.children ?? []).flatMap(walk)];
  });
  const elementOf = (path: string) => routes.find((r) => r.path === path)?.element;
  const Where = () => {
    const { pathname, search } = useLocation();
    return <p>{`${pathname}${search}`}</p>;
  };

  it.each([
    ['showtimes', 'schedule'],
    ['showtimes/new', 'schedule/new'],
  ])('/%s leads to /%s with the day kept', async (from, to) => {
    const base = `/manager/cinemas/${CINEMA}`;
    const memory = createMemoryRouter(
      [
        {
          path: `/manager/cinemas/:cinemaId/${from}`,
          element: elementOf(`manager/cinemas/:cinemaId/${from}`),
        },
        { path: `/manager/cinemas/:cinemaId/${to}`, element: <Where /> },
      ],
      { initialEntries: [`${base}/${from}?date=${DATE}`] },
    );
    render(<RouterProvider router={memory} />);
    expect(await screen.findByText(`${base}/${to}?date=${DATE}`)).toBeInTheDocument();
  });
});
