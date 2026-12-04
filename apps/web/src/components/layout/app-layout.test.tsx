import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useState } from 'react';
import { createMemoryRouter, Link, RouterProvider, useSearchParams } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePageTitle } from '@/lib/page-title';
import { AppLayout } from './app-layout';

// The header and footer are not what is tested here; the notification socket needs a server.
vi.mock('./site-header', () => ({ SiteHeader: () => <header>header</header> }));
vi.mock('./site-footer', () => ({ SiteFooter: () => <footer>footer</footer> }));
vi.mock('@/features/notifications/use-notification-stream', () => ({
  useNotificationStream: () => undefined,
}));

function First() {
  usePageTitle('Phim');
  return (
    <>
      <h1>Phim</h1>
      <Link to="/second">Mở trang hai</Link>
      <Link to="/?page=2">Trang sau</Link>
    </>
  );
}

function Second() {
  usePageTitle('Trang hai');
  return <h1>Trang hai</h1>;
}

function Loading() {
  const [params] = useSearchParams();
  usePageTitle(params.get('name'));
  return <p>Đang tải…</p>;
}

/** A page that draws its heading once its data has arrived. */
function Late() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), 50);
    return () => clearTimeout(timer);
  }, []);
  return ready ? <h1>Đơn TKF001</h1> : <p>Đang tải đơn…</p>;
}

function renderApp() {
  const router = createMemoryRouter(
    [
      {
        element: <AppLayout />,
        children: [
          { index: true, element: <First /> },
          { path: 'second', element: <Second /> },
          { path: 'loading', element: <Loading /> },
          { path: 'late', element: <Late /> },
        ],
      },
    ],
    { initialEntries: ['/'] },
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { router, user: userEvent.setup() };
}

beforeEach(() => {
  document.title = 'Ticketify';
});

describe('AppLayout: page titles and focus after navigation', () => {
  it('names the tab after the page, and leaves focus alone on the first load', () => {
    renderApp();
    expect(document.title).toBe('Phim · Ticketify');
    expect(document.body).toHaveFocus();
  });

  it('after a link, focus is on the new page heading and the title changes', async () => {
    const { user } = renderApp();
    await user.click(screen.getByRole('link', { name: 'Mở trang hai' }));

    const heading = await screen.findByRole('heading', { name: 'Trang hai' });
    expect(heading).toHaveFocus();
    expect(heading).toHaveAttribute('tabindex', '-1');
    expect(document.title).toBe('Trang hai · Ticketify');
  });

  it('a page with no heading yet: focus goes to <main>, the title is the site name', async () => {
    const { router } = renderApp();
    await router.navigate('/loading');

    expect(await screen.findByText('Đang tải…')).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveFocus();
    expect(document.title).toBe('Ticketify');
  });

  it('a heading drawn after loading still gets focus, if the user has not moved on', async () => {
    const { router } = renderApp();
    await router.navigate('/late');

    expect(await screen.findByText('Đang tải đơn…')).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveFocus();
    const heading = await screen.findByRole('heading', { name: 'Đơn TKF001' });
    await waitFor(() => expect(heading).toHaveFocus());
  });

  it('only the query changes (filters, pages, tabs): focus stays where it was', async () => {
    const { user } = renderApp();
    const next = screen.getByRole('link', { name: 'Trang sau' });
    await user.click(next);

    expect(next).toHaveFocus();
  });
});
