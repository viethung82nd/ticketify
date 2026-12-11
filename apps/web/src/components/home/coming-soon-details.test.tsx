import { AgeRating, type Movie, MovieStatus } from '@ticketify/shared';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { ComingSoonDetails } from './coming-soon-details';

type DatesQuery = { isPending: boolean; isError: boolean; data?: { dates: string[] } };
const dates = vi.fn<() => DatesQuery>();
vi.mock('@/features/showtimes/showtimes-api', () => ({
  useMovieShowtimeDates: () => dates(),
}));

const movie: Movie = {
  id: '0190f0a0-0000-7000-8000-000000000001',
  title: 'Bà Chúa Tuyết',
  originalTitle: null,
  slug: 'ba-chua-tuyet',
  synopsis: 'Một chuyến đi về phương Bắc.',
  duration: 85,
  ageRating: AgeRating.P,
  status: MovieStatus.COMING_SOON,
  releaseDate: '2026-12-25',
  posterUrl: null,
  backdropUrl: null,
  endDate: null,
  director: null,
  cast: [],
  language: null,
  subtitle: null,
  trailerUrl: null,
  genres: [{ id: '0190f0a0-0000-7000-8000-000000000002', name: 'Hoạt hình', slug: 'hoat-hinh' }],
};

async function open() {
  render(
    <MemoryRouter>
      <ComingSoonDetails movie={movie} />
    </MemoryRouter>,
  );
  await userEvent.click(screen.getByRole('button', { name: /Xem thêm/ }));
  return screen.getByRole('dialog', { name: 'Bà Chúa Tuyết' });
}

describe('ComingSoonDetails', () => {
  it('shows the film and says it has no schedule yet, with the release day', async () => {
    dates.mockReturnValue({ isPending: false, isError: false, data: { dates: [] } });
    const dialog = await open();
    expect(dialog).toHaveTextContent('Hoạt hình');
    expect(dialog).toHaveTextContent('Một chuyến đi về phương Bắc.');
    expect(dialog).toHaveTextContent('Phim chưa có lịch chiếu');
    expect(dialog).toHaveTextContent('Dự kiến khởi chiếu 25/12/2026');
    expect(screen.getByRole('link', { name: /Trang phim/ })).toHaveAttribute(
      'href',
      '/movies/ba-chua-tuyet',
    );
  });

  it('points to the schedule instead when there already is one', async () => {
    dates.mockReturnValue({ isPending: false, isError: false, data: { dates: ['2026-12-20'] } });
    const dialog = await open();
    expect(dialog).toHaveTextContent('Đã có lịch chiếu từ');
    expect(dialog).not.toHaveTextContent('Phim chưa có lịch chiếu');
  });

  it('claims nothing about the schedule when it could not be loaded', async () => {
    dates.mockReturnValue({ isPending: false, isError: true, data: undefined });
    const dialog = await open();
    expect(dialog).not.toHaveTextContent('chưa có lịch chiếu');
    expect(dialog).not.toHaveTextContent('Đã có lịch chiếu');
  });
});
