import { useAuthStore } from '@/features/auth/auth-store';
import { useProfile } from '@/features/profile/profile-api';
import { useCinemas } from './cinemas-api';

/**
 * The signed-in user's favourite cinema when it is still on sale, else `''` (every cinema). The
 * schedule filters start on it (ROADMAP C.7).
 */
export function useFavoriteCinemaId(): string {
  const signedIn = useAuthStore((state) => state.status === 'authenticated');
  const profile = useProfile(signedIn);
  const cinemas = useCinemas();
  const id = profile.data?.favoriteCinemaId;
  return id && cinemas.data?.some((cinema) => cinema.id === id) ? id : '';
}
