import { Navigate, useLocation } from 'react-router';

/** Redirects an old URL to its new place relative to the URL path, keeping the query (`?date=`). */
export function MovedTo({ path }: { path: string }) {
  const { search } = useLocation();
  return <Navigate to={{ pathname: path, search }} relative="path" replace />;
}
