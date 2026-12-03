import { AgeRating, type Movie, MovieStatus } from '@ticketify/shared';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { MovieCard, RankedMovieCard } from './movie-card';

const movie = (overrides: Partial<Movie> = {}): Movie => ({
  id: '0190f0a0-0000-7000-8000-000000000001',
  title: 'Mùa Hạ Cuối Cùng',
  originalTitle: null,
  slug: 'mua-ha-cuoi-cung',
  synopsis: null,
  duration: 112,
  ageRating: AgeRating.T13,
  status: MovieStatus.NOW_SHOWING,
  releaseDate: '2026-11-14',
  posterUrl: null,
  backdropUrl: null,
  endDate: null,
  director: null,
  cast: [],
  language: null,
  subtitle: null,
  trailerUrl: null,
  genres: [
    { id: '0190f0a0-0000-7000-8000-000000000002', name: 'Tâm lý', slug: 'tam-ly' },
    { id: '0190f0a0-0000-7000-8000-000000000003', name: 'Tình cảm', slug: 'tinh-cam' },
  ],
  ...overrides,
});

const renderCard = (m: Movie) =>
  render(
    <MemoryRouter>
      <MovieCard movie={m} />
    </MemoryRouter>,
  );

describe('MovieCard', () => {
  it('links to the movie and shows rating, status, year, length and first genre', () => {
    renderCard(movie());
    expect(screen.getByRole('link')).toHaveAttribute('href', '/movies/mua-ha-cuoi-cung');
    expect(screen.getByRole('heading', { name: 'Mùa Hạ Cuối Cùng' })).toBeInTheDocument();
    expect(screen.getByTitle('Phân loại T13')).toHaveTextContent('T13');
    expect(screen.getByText('Đang chiếu')).toBeInTheDocument();
    expect(screen.getByText('2026 · 1 giờ 52 phút · Tâm lý')).toBeInTheDocument();
  });

  it('a coming movie shows the day it opens', () => {
    renderCard(movie({ status: MovieStatus.COMING_SOON, releaseDate: '2026-12-24' }));
    expect(screen.getByText('Từ 24/12')).toBeInTheDocument();
  });

  it('a movie without genres leaves the genre out of the line', () => {
    renderCard(movie({ genres: [] }));
    expect(screen.getByText('2026 · 1 giờ 52 phút')).toBeInTheDocument();
  });
});

describe('RankedMovieCard', () => {
  const renderRanked = (rank: number, ticketsSold: number) =>
    render(
      <MemoryRouter>
        <RankedMovieCard item={{ rank, ticketsSold, movie: movie() }} />
      </MemoryRouter>,
    );

  it('shows the rank as a big two-digit number and tells screen readers the place', () => {
    renderRanked(3, 1250);
    expect(screen.getByText('03')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByRole('heading')).toHaveTextContent('Hạng 3: Mùa Hạ Cuối Cùng');
    expect(screen.getByText('1.250 vé đã bán')).toBeInTheDocument();
  });

  it('a movie that only fills the list shows its details instead of 0 tickets', () => {
    renderRanked(10, 0);
    expect(screen.getByText('10')).toBeInTheDocument();
    expect(screen.queryByText(/vé đã bán/)).not.toBeInTheDocument();
    expect(screen.getByText('2026 · 1 giờ 52 phút · Tâm lý')).toBeInTheDocument();
  });
});
