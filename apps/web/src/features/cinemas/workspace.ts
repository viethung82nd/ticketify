import { useParams } from 'react-router';

/**
 * Where the room, showtime and booking screens send their requests and links (docs/product/multi-cinema.md).
 * Under `/manager/cinemas/:cinemaId/*` they run one cinema through the manager API, which the
 * server scopes to that cinema; anywhere else they are the platform admin's screens over `/admin`.
 */
export interface Workspace {
  /** Set on the manager screens. */
  cinemaId?: string;
  /** API prefix: `/admin` or `/manager/cinemas/:cinemaId`. */
  api: string;
  /** Page prefix, same shape as `api`. */
  pages: string;
}

export const ADMIN_WORKSPACE: Workspace = { api: '/admin', pages: '/admin' };

export const managerWorkspace = (cinemaId: string): Workspace => {
  const base = `/manager/cinemas/${cinemaId}`;
  return { cinemaId, api: base, pages: base };
};

export function useWorkspace(): Workspace {
  const { cinemaId } = useParams();
  return cinemaId ? managerWorkspace(cinemaId) : ADMIN_WORKSPACE;
}
