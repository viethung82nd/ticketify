import { RoomStatus } from '@ticketify/shared';
import { type FormEvent, useState } from 'react';
import { useParams } from 'react-router';
import { AdminShell } from '@/components/admin/admin-shell';
import { ErrorState } from '@/components/catalog/query-states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { toast } from '@/components/ui/toast-store';
import { FormAlert } from '@/features/auth/auth-card';
import {
  maintainSeats,
  restoreSeats,
  setRoomStatus,
  useMaintenance,
  useOpsMutation,
} from '@/features/cinema-ops/ops-api';
import {
  opsErrorDetails,
  opsErrorMessage,
  Panel,
  useAction,
  when,
} from '@/features/cinema-ops/ops-ui';
import { useRoom, useRooms } from '@/features/rooms/use-rooms';

const STATUS_LABELS: Record<RoomStatus, string> = {
  [RoomStatus.ACTIVE]: 'Hoạt động',
  [RoomStatus.INACTIVE]: 'Tạm ngưng',
  [RoomStatus.MAINTENANCE]: 'Bảo trì',
};

function RoomStatusForm({
  cinemaId,
  roomId,
  status,
}: {
  cinemaId: string;
  roomId: string;
  status: RoomStatus;
}) {
  const [next, setNext] = useState<RoomStatus>(status);
  const [reason, setReason] = useState('');
  const action = useAction();
  const save = useOpsMutation(cinemaId, () =>
    setRoomStatus(cinemaId, roomId, {
      status: next,
      reason: next === RoomStatus.ACTIVE ? undefined : reason.trim(),
    }),
  );
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (await action.run(() => save.mutateAsync(undefined)))
      toast({ tone: 'success', title: 'Đã đổi trạng thái phòng' });
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-wrap items-end gap-3">
      <label className="space-y-1 text-sm">
        <span className="block text-muted-foreground">Trạng thái</span>
        <Select
          value={next}
          onChange={(e) => setNext(e.target.value as RoomStatus)}
          className="w-40"
        >
          {Object.values(RoomStatus).map((value) => (
            <option key={value} value={value}>
              {STATUS_LABELS[value]}
            </option>
          ))}
        </Select>
      </label>
      {next !== RoomStatus.ACTIVE && (
        <label className="space-y-1 text-sm">
          <span className="block text-muted-foreground">Lý do</span>
          <Input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
            className="w-72"
          />
        </label>
      )}
      <Button type="submit" disabled={action.busy}>
        Lưu
      </Button>
      <div className="w-full">
        <FormAlert message={action.error} />
      </div>
    </form>
  );
}

/** Pick broken seats on the map and take them out of sale (or put them back). */
function SeatMaintenance({ cinemaId, roomId }: { cinemaId: string; roomId: string }) {
  const api = `/manager/cinemas/${cinemaId}`;
  const { data: room } = useRoom(api, roomId);
  const { data: state, error, refetch } = useMaintenance(cinemaId, roomId);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState('');
  const [needsAck, setNeedsAck] = useState(false);
  const action = useAction();
  const mutate = useOpsMutation(cinemaId, (fn: () => Promise<unknown>) => fn());
  const broken = new Set(state?.seats.map((seat) => seat.seatId));

  const toggle = (id: string) => {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  };
  const take = async (acknowledgeBookings: boolean) => {
    const seatIds = [...picked].filter((id) => !broken.has(id));
    action.setError(null);
    try {
      await mutate.mutateAsync(() =>
        maintainSeats(cinemaId, roomId, { seatIds, reason: reason.trim(), acknowledgeBookings }),
      );
      setPicked(new Set());
      setNeedsAck(false);
      void refetch();
      toast({ tone: 'success', title: 'Đã đưa ghế vào bảo trì' });
    } catch (e) {
      setNeedsAck(Boolean(opsErrorDetails(e)?.affected));
      action.setError(opsErrorMessage(e));
    }
  };
  const restore = async () => {
    const seatIds = [...picked].filter((id) => broken.has(id));
    if (await action.run(() => mutate.mutateAsync(() => restoreSeats(cinemaId, roomId, seatIds)))) {
      setPicked(new Set());
      void refetch();
    }
  };

  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!room || !state)
    return (
      <div
        role="status"
        aria-label="Đang tải"
        className="h-40 animate-pulse rounded-xl bg-line/5"
      />
    );
  const rows = [...new Set(room.seats.map((seat) => seat.row))];
  return (
    <div className="space-y-4">
      <div className="space-y-1 overflow-x-auto" role="group" aria-label="Sơ đồ ghế">
        {rows.map((row) => (
          <div key={row} className="flex gap-1">
            <span className="w-6 text-xs text-muted-foreground">{row}</span>
            {room.seats
              .filter((seat) => seat.row === row)
              .map((seat) => {
                const label = `${seat.row}${seat.number}`;
                return (
                  <button
                    key={seat.id}
                    type="button"
                    aria-pressed={picked.has(seat.id)}
                    aria-label={`${label}${broken.has(seat.id) ? ' (đang bảo trì)' : ''}`}
                    disabled={!seat.isActive}
                    onClick={() => toggle(seat.id)}
                    className={`size-8 rounded text-[10px] ${
                      picked.has(seat.id)
                        ? 'bg-brand text-brand-foreground'
                        : broken.has(seat.id)
                          ? 'bg-destructive/30 text-cream'
                          : 'bg-line/10 text-muted-foreground'
                    } disabled:opacity-20`}
                  >
                    {seat.number}
                  </button>
                );
              })}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className="block text-muted-foreground">Lý do bảo trì</span>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} className="w-72" />
        </label>
        <Button
          disabled={action.busy || picked.size === 0 || !reason.trim()}
          onClick={() => void take(false)}
        >
          Bảo trì ghế đã chọn
        </Button>
        {needsAck && (
          <Button variant="destructive" disabled={action.busy} onClick={() => void take(true)}>
            Vẫn bảo trì (khách cần đổi chỗ)
          </Button>
        )}
        <Button
          variant="outline"
          disabled={action.busy || picked.size === 0}
          onClick={() => void restore()}
        >
          Mở bán lại
        </Button>
      </div>
      <FormAlert message={action.error} />
      {state.affected.length > 0 && (
        <div className="space-y-1 text-sm">
          <p className="font-medium text-cream">Đơn trên ghế bảo trì cần đổi chỗ hoặc hoàn tiền:</p>
          <ul className="list-disc pl-5 text-muted-foreground">
            {state.affected.map((row) => (
              <li key={`${row.bookingId}-${row.seatId}`}>
                {row.bookingCode} · ghế {row.seatLabel} · {row.movieTitle} {when(row.startsAt)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** `/manager/cinemas/:cinemaId/room-ops` (UC-M03): room status and long-term seat maintenance. */
export function ManagerRoomOpsPage() {
  const { cinemaId = '' } = useParams();
  const { data: rooms } = useRooms(`/manager/cinemas/${cinemaId}`);
  const [roomId, setRoomId] = useState('');
  const room = rooms?.find((r) => r.id === roomId);
  return (
    <AdminShell title="Vận hành phòng" description="Tạm ngưng, bảo trì phòng hoặc từng ghế hỏng.">
      <div className="space-y-6 pb-10">
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">Phòng</span>
          <Select value={roomId} onChange={(e) => setRoomId(e.target.value)} className="w-56">
            <option value="">Chọn phòng…</option>
            {rooms?.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} · {STATUS_LABELS[r.status]}
              </option>
            ))}
          </Select>
        </label>
        {room && (
          <>
            <Panel title="Trạng thái phòng">
              <RoomStatusForm
                key={room.id}
                cinemaId={cinemaId}
                roomId={room.id}
                status={room.status}
              />
            </Panel>
            <Panel title="Ghế bảo trì">
              <SeatMaintenance key={room.id} cinemaId={cinemaId} roomId={room.id} />
            </Panel>
          </>
        )}
      </div>
    </AdminShell>
  );
}
