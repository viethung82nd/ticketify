import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface DutyRoomStore {
  /** The room this device is on duty at; `null` = every room of the staff's scope. */
  roomId: string | null;
  setRoomId: (roomId: string | null) => void;
}

/**
 * "Đang trực: Phòng A" for staff given several rooms: narrows the staff showtime lists to one
 * room. Kept per device (a door tablet stays at its door), not per account.
 */
export const useDutyRoom = create<DutyRoomStore>()(
  persist(
    (set) => ({
      roomId: null,
      setRoomId: (roomId) => set({ roomId }),
    }),
    { name: 'ticketify.duty-room' },
  ),
);
