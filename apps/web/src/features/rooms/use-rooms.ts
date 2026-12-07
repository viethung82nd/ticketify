import { useQuery } from '@tanstack/react-query';
import axios from 'axios';
import { getRoom, listRooms } from './rooms-api';

export const roomKeys = {
  all: ['rooms'] as const,
  list: (api: string) => ['rooms', 'list', api] as const,
  detail: (api: string, id: string) => ['rooms', 'detail', api, id] as const,
};

const retryUnlessClientError = (failureCount: number, error: unknown): boolean => {
  const status = axios.isAxiosError(error) ? error.response?.status : undefined;
  return failureCount < 1 && !(status !== undefined && status >= 400 && status < 500);
};

export const useRooms = (api: string) =>
  useQuery({ queryKey: roomKeys.list(api), queryFn: () => listRooms(api) });

/**
 * The seat editor diffs its draft against this snapshot, so it must not change behind the
 * user's back: no refetch on focus, refreshed only after a save or an explicit reload.
 */
export const useRoom = (api: string, id: string) =>
  useQuery({
    queryKey: roomKeys.detail(api, id),
    queryFn: () => getRoom(api, id),
    retry: retryUnlessClientError,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
