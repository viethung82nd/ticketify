import {
  type AdminRoom,
  adminRoomSchema,
  type AdminRoomSummary,
  adminRoomSummarySchema,
  type CreateRoomRequest,
  type RenameRoomRequest,
  type UpdateSeatsRequest,
} from '@ticketify/shared';
import { z } from 'zod';
import { apiClient } from '@/lib/api-client';

// `api` is the workspace prefix (features/cinemas/workspace.ts): `/admin` or a manager's cinema.

export async function listRooms(api: string): Promise<AdminRoomSummary[]> {
  const res = await apiClient.get<unknown>(`${api}/rooms`);
  return z.array(adminRoomSummarySchema).parse(res.data);
}

export async function getRoom(api: string, id: string): Promise<AdminRoom> {
  const res = await apiClient.get<unknown>(`${api}/rooms/${id}`);
  return adminRoomSchema.parse(res.data);
}

export async function createRoom(api: string, body: CreateRoomRequest): Promise<AdminRoom> {
  const res = await apiClient.post<unknown>(`${api}/rooms`, body);
  return adminRoomSchema.parse(res.data);
}

export async function renameRoom(
  api: string,
  id: string,
  body: RenameRoomRequest,
): Promise<AdminRoom> {
  const res = await apiClient.patch<unknown>(`${api}/rooms/${id}`, body);
  return adminRoomSchema.parse(res.data);
}

export async function deleteRoom(api: string, id: string): Promise<void> {
  await apiClient.delete(`${api}/rooms/${id}`);
}

/** All-or-nothing; returns the whole new grid. */
export async function updateSeats(
  api: string,
  id: string,
  body: UpdateSeatsRequest,
): Promise<AdminRoom> {
  const res = await apiClient.patch<unknown>(`${api}/rooms/${id}/seats`, body);
  return adminRoomSchema.parse(res.data);
}
