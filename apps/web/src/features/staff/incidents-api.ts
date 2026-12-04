import { type SeatIncident, type SeatIncidentRequest, seatIncidentSchema } from '@ticketify/shared';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';

export const incidentKeys = { room: (roomId: string) => ['staff', 'incidents', roomId] as const };

/** `GET /staff/incidents?roomId=`: broken seats still out of sale in this room. */
export const useRoomIncidents = (roomId: string) =>
  useQuery({
    queryKey: incidentKeys.room(roomId),
    queryFn: async (): Promise<SeatIncident[]> =>
      seatIncidentSchema
        .array()
        .parse((await apiClient.get<unknown>('/staff/incidents', { params: { roomId } })).data),
  });

/** `POST /staff/incidents`: all the seats or none (409 SEAT_NOT_BLOCKABLE). */
export async function openIncidents(body: SeatIncidentRequest): Promise<SeatIncident[]> {
  const res = await apiClient.post<unknown>('/staff/incidents', body);
  return seatIncidentSchema.array().parse(res.data);
}

/** `POST /staff/incidents/:id/resolve`: the seat goes back on sale. */
export async function resolveIncident(id: string): Promise<void> {
  await apiClient.post(`/staff/incidents/${id}/resolve`);
}
