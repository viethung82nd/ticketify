import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { HeaderSearch } from './header-search';

/** The search box on every route, starting at `path`. */
function renderAt(path: string) {
  const router = createMemoryRouter([{ path: '*', element: <HeaderSearch /> }], {
    initialEntries: [path],
  });
  render(<RouterProvider router={router} />);
  const box = () => screen.getByRole('searchbox', { name: 'Tìm phim theo tên' });
  return { router, box, user: userEvent.setup() };
}

const urlOf = (router: ReturnType<typeof createMemoryRouter>) =>
  router.state.location.pathname + router.state.location.search;

describe('HeaderSearch', () => {
  it('from another page: opens the movie list with the trimmed title', async () => {
    const { router, box, user } = renderAt('/bookings/1');
    await user.type(box(), '  Bố già {Enter}');
    expect(urlOf(router)).toBe(`/movies?q=${encodeURIComponent('Bố già').replace(/%20/g, '+')}`);
  });

  it('on the movie list: keeps status and genre, drops the page number', async () => {
    const { router, box, user } = renderAt('/movies?status=NOW_SHOWING&genre=hai&page=3');
    await user.type(box(), 'mai');
    await user.click(screen.getByRole('button', { name: 'Tìm' }));
    expect(urlOf(router)).toBe('/movies?status=NOW_SHOWING&genre=hai&q=mai');
  });

  it('shows the current search and clears it when submitted empty', async () => {
    const { router, box, user } = renderAt('/movies?q=mai&status=COMING_SOON');
    expect(box()).toHaveValue('mai');
    await user.clear(box());
    await user.keyboard('{Enter}');
    expect(urlOf(router)).toBe('/movies?status=COMING_SOON');
  });

  it('outside the movie list the box starts empty, whatever the query string holds', () => {
    const { box } = renderAt('/payment/result?q=abc');
    expect(box()).toHaveValue('');
  });
});
