import type { ShowtimeListItem } from '@ticketify/shared';

/** Showtimes by room name, rooms and times in the order given (the API sorts by start). */
export function groupByRoom(showtimes: ShowtimeListItem[]): [string, ShowtimeListItem[]][] {
  const rooms = new Map<string, ShowtimeListItem[]>();
  for (const showtime of showtimes) {
    rooms.set(showtime.room.name, [...(rooms.get(showtime.room.name) ?? []), showtime]);
  }
  return [...rooms];
}
