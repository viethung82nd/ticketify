import {
  type BookingCase,
  type ExchangeResult,
  PaymentProvider,
  RefundReason,
  RefundStatus,
  type RefundRequestView,
  Role,
} from '@ticketify/shared';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useParams } from 'react-router';
import { AdminShell } from '@/components/admin/admin-shell';
import { ErrorState } from '@/components/catalog/query-states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { TableScroll } from '@/components/ui/table-scroll';
import { toast } from '@/components/ui/toast-store';
import { FormAlert } from '@/features/auth/auth-card';
import { useAuthStore } from '@/features/auth/auth-store';
import { ExtendShiftButtons } from '@/features/cinema-ops/extend-shift';
import {
  approveRefund,
  type ExtendableAssignment,
  exchangeBooking,
  overtimeAssignmentOf,
  refundNow,
  rejectRefund,
  useBookingCase,
  useOccupancy,
  useOpsMutation,
  useRefunds,
} from '@/features/cinema-ops/ops-api';
import {
  opsErrorMessage,
  Panel,
  PinInput,
  REFUND_REASON_LABELS,
  td,
  th,
  useAction,
  vnd,
  when,
} from '@/features/cinema-ops/ops-ui';
import { getSeatMap, seatMapKeys } from '@/features/seats/seat-map-api';
import { isSelectable } from '@/features/seats/seat-selection';
import { cinemaTime, cinemaToday } from '@/lib/cinema-time';

const REFUND_STATUS_LABELS: Record<RefundStatus, string> = {
  [RefundStatus.PENDING]: 'Chờ duyệt',
  [RefundStatus.APPROVED]: 'Đã duyệt',
  [RefundStatus.REJECTED]: 'Từ chối',
};

/** Approve with the PIN (and an exception reason past the start), or reject with a note. */
function RefundDecision({ cinemaId, request }: { cinemaId: string; request: RefundRequestView }) {
  const [pin, setPin] = useState('');
  const [exception, setException] = useState('');
  const [note, setNote] = useState('');
  // The asker's till is past its overtime limit: the manager may extend their shift right here.
  const [overtime, setOvertime] = useState<ExtendableAssignment | null>(null);
  const canExtend = useAuthStore((state) => state.user?.role === Role.CINEMA_MANAGER);
  const action = useAction();
  const mutate = useOpsMutation(cinemaId, (fn: () => Promise<unknown>) => fn());
  const approve = async (event: FormEvent) => {
    event.preventDefault();
    setOvertime(null);
    const ok = await action.run(async () => {
      try {
        return await mutate.mutateAsync(() =>
          approveRefund(cinemaId, request.id, {
            managerPin: pin,
            exceptionReason: exception.trim() || undefined,
          }),
        );
      } catch (error) {
        setOvertime(overtimeAssignmentOf(error));
        throw error;
      }
    });
    setPin('');
    if (ok) toast({ tone: 'success', title: `Đã duyệt hoàn tiền ${request.booking.code}` });
  };
  return (
    <div className="space-y-2">
      <form onSubmit={(e) => void approve(e)} className="flex flex-wrap items-end gap-2">
        <PinInput value={pin} onChange={setPin} />
        <label className="space-y-1 text-sm">
          <span className="block text-muted-foreground">Lý do ngoại lệ (nếu suất đã chiếu)</span>
          <Input
            value={exception}
            onChange={(e) => setException(e.target.value)}
            className="w-64"
          />
        </label>
        <Button type="submit" size="sm" disabled={action.busy}>
          Duyệt
        </Button>
      </form>
      <div className="flex flex-wrap items-end gap-2">
        <Input
          aria-label="Lý do từ chối"
          placeholder="Lý do từ chối"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className="w-64"
        />
        <Button
          size="sm"
          variant="destructive"
          disabled={action.busy || !note.trim()}
          onClick={() =>
            void action.run(() =>
              mutate.mutateAsync(() => rejectRefund(cinemaId, request.id, note.trim())),
            )
          }
        >
          Từ chối
        </Button>
      </div>
      <FormAlert message={action.error} />
      {overtime && canExtend && (
        <ExtendShiftButtons
          cinemaId={cinemaId}
          assignment={overtime}
          choices={2}
          onExtended={() => {
            setOvertime(null);
            action.setError(null);
          }}
        />
      )}
    </div>
  );
}

function RefundQueue({ cinemaId }: { cinemaId: string }) {
  const [status, setStatus] = useState<RefundStatus | ''>(RefundStatus.PENDING);
  const { data, error, refetch } = useRefunds(cinemaId, status || undefined);
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  return (
    <div className="space-y-3">
      <Select
        aria-label="Lọc theo trạng thái"
        value={status}
        onChange={(e) => setStatus(e.target.value as RefundStatus | '')}
        className="w-44"
      >
        <option value="">Tất cả</option>
        {Object.values(RefundStatus).map((value) => (
          <option key={value} value={value}>
            {REFUND_STATUS_LABELS[value]}
          </option>
        ))}
      </Select>
      <TableScroll label="Yêu cầu hoàn tiền" busy={!data}>
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead>
            <tr>
              <th className={th}>Đơn</th>
              <th className={th}>Lý do</th>
              <th className={th}>Người yêu cầu</th>
              <th className={th}>Kết quả</th>
            </tr>
          </thead>
          <tbody>
            {data?.length === 0 && (
              <tr>
                <td colSpan={4} className={`${td} text-muted-foreground`}>
                  Không có yêu cầu.
                </td>
              </tr>
            )}
            {data?.map((request) => (
              <tr key={request.id} className="border-t border-line/10">
                <td className={td}>
                  <span className="block font-medium text-cream">{request.booking.code}</span>
                  <span className="text-xs text-muted-foreground">
                    {request.showtime.movieTitle} · {when(request.showtime.startsAt)} ·{' '}
                    {vnd(request.booking.total)}
                  </span>
                </td>
                <td className={td}>
                  {REFUND_REASON_LABELS[request.reason]}
                  {request.note && (
                    <span className="block text-xs text-muted-foreground">{request.note}</span>
                  )}
                </td>
                <td className={td}>
                  {request.requestedBy}
                  <span className="block text-xs text-muted-foreground">
                    {when(request.requestedAt)}
                  </span>
                </td>
                <td className={td}>
                  {request.status === RefundStatus.PENDING ? (
                    <RefundDecision cinemaId={cinemaId} request={request} />
                  ) : (
                    <span>
                      {REFUND_STATUS_LABELS[request.status]} · {request.decidedBy}
                      {request.amount !== null && ` · ${vnd(request.amount)}`}
                      {request.decisionNote && (
                        <span className="block text-xs text-muted-foreground">
                          {request.decisionNote}
                        </span>
                      )}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </div>
  );
}

/** UC-M04 at the manager's desk: refund straight away with the PIN. */
function RefundNow({ cinemaId, booking }: { cinemaId: string; booking: BookingCase }) {
  const [reason, setReason] = useState<RefundReason>(RefundReason.CUSTOMER_CANCEL);
  const [exception, setException] = useState('');
  const [pin, setPin] = useState('');
  const action = useAction();
  const refund = useOpsMutation(cinemaId, () =>
    refundNow(cinemaId, {
      bookingCode: booking.code,
      reason,
      managerPin: pin,
      exceptionReason: exception.trim() || undefined,
    }),
  );
  if (!booking.refund.allowed)
    return <p className="text-sm text-muted-foreground">Đơn này không hoàn tiền được.</p>;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void action
          .run(() => refund.mutateAsync(undefined))
          .then((ok) => {
            setPin('');
            if (ok) toast({ tone: 'success', title: `Đã hoàn tiền ${booking.code}` });
          });
      }}
      className="flex flex-wrap items-end gap-2"
    >
      <label className="space-y-1 text-sm">
        <span className="block text-muted-foreground">Lý do</span>
        <Select
          value={reason}
          onChange={(e) => setReason(e.target.value as RefundReason)}
          className="w-44"
        >
          {Object.values(RefundReason).map((value) => (
            <option key={value} value={value}>
              {REFUND_REASON_LABELS[value]}
            </option>
          ))}
        </Select>
      </label>
      {booking.refund.needsException && reason !== RefundReason.TECHNICAL_FAULT && (
        <label className="space-y-1 text-sm">
          <span className="block text-muted-foreground">Lý do ngoại lệ (≥ 10 ký tự)</span>
          <Input
            value={exception}
            onChange={(e) => setException(e.target.value)}
            className="w-64"
          />
        </label>
      )}
      <PinInput value={pin} onChange={setPin} />
      <Button type="submit" variant="destructive" disabled={action.busy}>
        Hoàn tiền
      </Button>
      <div className="w-full">
        <FormAlert message={action.error} />
      </div>
    </form>
  );
}

/** UC-M05: move the whole booking to seats of another showtime; price first, then confirm. */
function Exchange({ cinemaId, booking }: { cinemaId: string; booking: BookingCase }) {
  const [date, setDate] = useState(cinemaToday());
  const { data: shows } = useOccupancy(cinemaId, date);
  const [showtimeId, setShowtimeId] = useState('');
  const { data: map } = useQuery({
    queryKey: seatMapKeys.showtime(showtimeId),
    queryFn: () => getSeatMap(showtimeId),
    enabled: showtimeId !== '',
  });
  const [seatIds, setSeatIds] = useState<string[]>([]);
  const [quote, setQuote] = useState<ExchangeResult | null>(null);
  const [method, setMethod] = useState<'CASH' | 'CARD_POS'>(PaymentProvider.CASH);
  const [cash, setCash] = useState('');
  const [orphanReason, setOrphanReason] = useState('');
  const [pin, setPin] = useState('');
  const action = useAction();
  const exchange = useOpsMutation(cinemaId, (dryRun: boolean) =>
    exchangeBooking(cinemaId, {
      bookingCode: booking.code,
      showtimeId,
      seatIds,
      dryRun,
      managerPin: dryRun ? undefined : pin,
      paymentMethod: quote && quote.toCollect > 0 ? method : undefined,
      cashReceived: method === PaymentProvider.CASH && cash ? Number(cash) : undefined,
      orphanOverrideReason: orphanReason.trim() || undefined,
    }),
  );
  const need = booking.tickets.length;
  const toggle = (id: string) =>
    setSeatIds((current) =>
      current.includes(id)
        ? current.filter((s) => s !== id)
        : current.length < need
          ? [...current, id]
          : current,
    );
  const price = async () => setQuote((await action.run(() => exchange.mutateAsync(true))) ?? null);
  const confirm = async () => {
    const result = await action.run(() => exchange.mutateAsync(false));
    setPin('');
    if (result) {
      setQuote(null);
      setSeatIds([]);
      toast({
        tone: 'success',
        title: `Đã đổi sang đơn ${result.newBooking?.code ?? ''}`,
        description: result.change !== null ? `Tiền thối ${vnd(result.change)}` : undefined,
      });
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="space-y-1 text-sm">
          <span className="block text-muted-foreground">Ngày</span>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className="block text-muted-foreground">Suất mới</span>
          <Select
            value={showtimeId}
            onChange={(e) => {
              setShowtimeId(e.target.value);
              setSeatIds([]);
              setQuote(null);
            }}
            className="w-72"
          >
            <option value="">Chọn suất…</option>
            {shows?.map((show) => (
              <option key={show.id} value={show.id}>
                {cinemaTime(show.startsAt)} · {show.movie.title} · {show.room.name}
              </option>
            ))}
          </Select>
        </label>
      </div>
      {map && (
        <div className="space-y-1 overflow-x-auto" role="group" aria-label={`Chọn ${need} ghế mới`}>
          {[...new Set(map.seats.map((seat) => seat.row))].map((row) => (
            <div key={row} className="flex gap-1">
              <span className="w-6 text-xs text-muted-foreground">{row}</span>
              {map.seats
                .filter((seat) => seat.row === row)
                .map((seat) => (
                  <button
                    key={seat.id}
                    type="button"
                    aria-label={seat.label}
                    aria-pressed={seatIds.includes(seat.id)}
                    disabled={!isSelectable(seat)}
                    onClick={() => {
                      toggle(seat.id);
                      setQuote(null);
                    }}
                    className={`size-8 rounded text-[10px] disabled:opacity-20 ${
                      seatIds.includes(seat.id)
                        ? 'bg-brand text-brand-foreground'
                        : 'bg-line/10 text-muted-foreground'
                    }`}
                  >
                    {seat.number}
                  </button>
                ))}
            </div>
          ))}
          <p className="text-xs text-muted-foreground">
            Đã chọn {seatIds.length}/{need} ghế.
          </p>
        </div>
      )}
      <Button
        variant="outline"
        disabled={action.busy || seatIds.length !== need}
        onClick={() => void price()}
      >
        Tính chênh lệch
      </Button>
      {quote && (
        <div className="space-y-2 text-sm">
          <p>
            Giá cũ {vnd(quote.oldValue)} · giá mới {vnd(quote.newValue)} · cần thu{' '}
            <strong className="text-cream">{vnd(quote.toCollect)}</strong>
          </p>
          {quote.delta < 0 && (
            <p
              role="status"
              className="rounded-xl border border-amber-300/60 bg-amber-300/15 p-3 text-cream"
            >
              Vé mới rẻ hơn {vnd(-quote.delta)}. Phần chênh lệch sẽ không được hoàn lại.
            </p>
          )}
          {quote.orphanSeatLabels.length > 0 && (
            <label className="block space-y-1">
              <span className="block text-muted-foreground">
                Để lại ghế lẻ {quote.orphanSeatLabels.join(', ')}: ghi lý do
              </span>
              <Input
                value={orphanReason}
                onChange={(e) => setOrphanReason(e.target.value)}
                className="w-72"
              />
            </label>
          )}
          <div className="flex flex-wrap items-end gap-2">
            {quote.toCollect > 0 && (
              <>
                <Select
                  value={method}
                  onChange={(e) => setMethod(e.target.value as typeof method)}
                  className="w-36"
                  aria-label="Cách thu"
                >
                  <option value={PaymentProvider.CASH}>Tiền mặt</option>
                  <option value={PaymentProvider.CARD_POS}>Thẻ</option>
                </Select>
                {method === PaymentProvider.CASH && (
                  <Input
                    aria-label="Tiền khách đưa"
                    placeholder="Tiền khách đưa"
                    inputMode="numeric"
                    value={cash}
                    onChange={(e) => setCash(e.target.value.replace(/\D/g, ''))}
                    className="w-40"
                  />
                )}
              </>
            )}
            <PinInput value={pin} onChange={setPin} />
            <Button disabled={action.busy || pin.length !== 6} onClick={() => void confirm()}>
              Xác nhận đổi
            </Button>
          </div>
        </div>
      )}
      <FormAlert message={action.error} />
    </div>
  );
}

function BookingLookup({ cinemaId }: { cinemaId: string }) {
  const [draft, setDraft] = useState('');
  const [code, setCode] = useState('');
  const { data, error, isFetching } = useBookingCase(cinemaId, code);
  return (
    <div className="space-y-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setCode(draft.trim().toUpperCase());
        }}
        className="flex gap-2"
      >
        <Input
          aria-label="Mã đơn"
          placeholder="Mã đơn"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          className="w-56"
        />
        <Button type="submit" disabled={isFetching}>
          Tra cứu
        </Button>
      </form>
      {error && <FormAlert message={opsErrorMessage(error)} />}
      {data && (
        <div className="space-y-4">
          <dl className="grid gap-2 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-muted-foreground">Đơn</dt>
              <dd className="text-cream">
                {data.code} · {data.status}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Khách</dt>
              <dd className="text-cream">{data.customer.name}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Suất</dt>
              <dd className="text-cream">
                {data.showtime.movieTitle} · {when(data.showtime.startsAt)} ·{' '}
                {data.showtime.roomName}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Tổng</dt>
              <dd className="text-cream">{vnd(data.total)}</dd>
            </div>
          </dl>
          <p className="text-sm text-muted-foreground">
            Vé:{' '}
            {data.tickets
              .map(
                (t) =>
                  `${t.seatLabel}${t.checkedInAt ? ' (đã soát)' : ''}${t.printCount ? ` · in ${t.printCount} lần` : ''}`,
              )
              .join(', ')}
          </p>
          <Panel title="Hoàn tiền">
            <RefundNow key={data.id} cinemaId={cinemaId} booking={data} />
          </Panel>
          <Panel title="Đổi suất / đổi ghế">
            <Exchange key={data.id} cinemaId={cinemaId} booking={data} />
          </Panel>
        </div>
      )}
    </div>
  );
}

/** `/manager/cinemas/:cinemaId/booking-ops` (UC-M04, UC-M05). */
export function ManagerBookingOpsPage() {
  const { cinemaId = '' } = useParams();
  return (
    <AdminShell
      title="Hoàn & đổi vé"
      description="Duyệt yêu cầu hoàn tiền từ quầy, tra cứu đơn để hoàn hoặc đổi."
    >
      <div className="space-y-6 pb-10">
        <Panel title="Yêu cầu hoàn tiền">
          <RefundQueue cinemaId={cinemaId} />
        </Panel>
        <Panel title="Tra cứu đơn">
          <BookingLookup cinemaId={cinemaId} />
        </Panel>
      </div>
    </AdminShell>
  );
}
