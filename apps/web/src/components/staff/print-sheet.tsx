import {
  type BookingSeat,
  type ConcessionOrder,
  formatVnd,
  type TicketPrint,
} from '@ticketify/shared';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { PROVIDER_LABELS } from '@/features/admin-payments/payment-labels';
import { AUDIENCE_LABELS } from '@/features/staff/audience-labels';
import { cinemaDate, cinemaTime } from '@/lib/cinema-time';

/** A ticket sold with a UC-S04 discount before 12/2026 still says whose price it is. */
const audienceOf = (seat: BookingSeat) =>
  seat.audienceDiscount > 0 ? `${AUDIENCE_LABELS[seat.audience]} · ` : '';

const vnd = (amount: number) => `${formatVnd(amount)} đ`;
const stamp = (iso: string) =>
  `${cinemaTime(iso)} ${cinemaDate(iso).split('-').reverse().join('/')}`;

/** Rendered outside the app root, shown only when printing (see `.print-sheet` in index.css). */
function PrintSheet({ children }: { children: ReactNode }) {
  return createPortal(<div className="print-sheet">{children}</div>, document.body);
}

function Line({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '2mm' }}>
      <span>{label}</span>
      <span style={{ fontWeight: 600, textAlign: 'right' }}>{value}</span>
    </div>
  );
}

const rule = <hr style={{ border: 0, borderTop: '1px dashed #000', margin: '2mm 0' }} />;

/** One paper ticket per seat, each on its own page of the roll, then the receipt. */
export function TicketPrintSheet({ data }: { data: TicketPrint }) {
  const { booking } = data;
  const seats = new Map(booking.seats.map((seat) => [seat.label, seat]));
  return (
    <PrintSheet>
      {data.tickets.map((ticket) => {
        const seat = seats.get(ticket.seatLabel);
        return (
          <section key={ticket.code} className="print-page" style={{ textAlign: 'center' }}>
            <p style={{ fontWeight: 700, letterSpacing: '0.1em' }}>TICKETIFY</p>
            <p style={{ fontSize: '13pt', fontWeight: 700, margin: '2mm 0' }}>
              {booking.movie.title}
            </p>
            <p>
              {stamp(booking.showtime.startsAt)} · {booking.cinema.name}, {booking.room.name}
            </p>
            <p style={{ fontSize: '22pt', fontWeight: 700, margin: '2mm 0' }}>{ticket.seatLabel}</p>
            {seat && (
              <p>
                {audienceOf(seat)}
                {vnd(seat.price - seat.audienceDiscount)}
              </p>
            )}
            {ticket.qrImage ? (
              <img
                src={ticket.qrImage}
                alt={`Mã QR vé ${ticket.code}`}
                style={{ width: '40mm', height: '40mm', margin: '2mm auto' }}
              />
            ) : (
              <p style={{ margin: '4mm 0' }}>Vé đã soát / không còn hiệu lực</p>
            )}
            <p style={{ fontFamily: 'monospace', fontSize: '12pt' }}>{ticket.code}</p>
            <p style={{ fontSize: '9pt' }}>Đơn {booking.code}</p>
          </section>
        );
      })}
      <section className="print-page">
        <p style={{ textAlign: 'center', fontWeight: 700 }}>BIÊN LAI · {booking.code}</p>
        {rule}
        {booking.seats.map((seat) => (
          <Line
            key={seat.seatId}
            label={`Ghế ${seat.label}${seat.audienceDiscount > 0 ? ` (${AUDIENCE_LABELS[seat.audience]})` : ''}`}
            value={vnd(seat.price - seat.audienceDiscount)}
          />
        ))}
        {booking.combos.map((combo) => (
          <Line
            key={combo.comboId}
            label={`${combo.quantity} × ${combo.name}`}
            value={vnd(combo.amount)}
          />
        ))}
        {rule}
        <Line label="Tổng" value={vnd(booking.total)} />
        {data.paidWith && <Line label="Thanh toán" value={PROVIDER_LABELS[data.paidWith]} />}
        {rule}
        <p style={{ fontSize: '9pt' }}>
          In lúc {stamp(data.printedAt)} · {data.cashierName}
        </p>
      </section>
    </PrintSheet>
  );
}

/** The receipt of a snack order sold on its own. */
export function ConcessionPrintSheet({ order }: { order: ConcessionOrder }) {
  return (
    <PrintSheet>
      <section className="print-page">
        <p style={{ textAlign: 'center', fontWeight: 700 }}>TICKETIFY · BẮP NƯỚC</p>
        <p style={{ textAlign: 'center', fontFamily: 'monospace' }}>{order.code}</p>
        {rule}
        {order.items.map((item) => (
          <Line
            key={item.comboId}
            label={`${item.quantity} × ${item.name}`}
            value={vnd(item.amount)}
          />
        ))}
        {rule}
        <Line label="Tổng" value={vnd(order.total)} />
        <Line label="Thanh toán" value={PROVIDER_LABELS[order.method]} />
        {order.cashReceived !== null && <Line label="Khách đưa" value={vnd(order.cashReceived)} />}
        {order.change !== null && <Line label="Tiền thừa" value={vnd(order.change)} />}
        {rule}
        <p style={{ fontSize: '9pt' }}>
          {stamp(order.createdAt)} · {order.cashierName}
        </p>
      </section>
    </PrintSheet>
  );
}
