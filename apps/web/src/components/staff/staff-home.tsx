import { Navigate } from 'react-router';
import { useAuthStore } from '@/features/auth/auth-store';
import { staffHomeFor } from './staff-modes';

/** `/staff`: straight to the first working screen this role may open. */
export function StaffHome() {
  const role = useAuthStore((state) => state.user?.role);
  return <Navigate to={staffHomeFor(role)} replace />;
}
