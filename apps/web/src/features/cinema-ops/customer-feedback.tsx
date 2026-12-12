import {
  type Booking,
  BookingStatus,
  FeedbackCategory,
  FeedbackVisibility,
  type SetManagerPinRequest,
} from '@ticketify/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { FormAlert } from '@/features/auth/auth-card';
import { apiClient } from '@/lib/api-client';
import { cinemaDate } from '@/lib/cinema-time';
import { editFeedback, listCinemaFeedback, listMyFeedback, writeFeedback } from './ops-api';
import { CATEGORY_LABELS, PinInput, useAction } from './ops-ui';

const stars = (rating: number) => `${'★'.repeat(rating)}${'☆'.repeat(5 - rating)}`;
const myKey = ['me', 'cinema-feedback'] as const;

/** UC-M12: the customer's feedback about the cinema of this booking, once the showtime started. */
export function BookingFeedback({ booking }: { booking: Booking }) {
  // Read once: the page is reopened rather than watched across the start of the showtime.
  const [now] = useState(() => Date.now());
  const started = Date.parse(booking.showtime.startsAt) <= now;
  const { data } = useQuery({ queryKey: myKey, queryFn: listMyFeedback, enabled: started });
  const client = useQueryClient();
  const mine = data?.find((row) => row.bookingCode === booking.code);
  const [editing, setEditing] = useState(false);
  const [rating, setRating] = useState(5);
  const [category, setCategory] = useState<FeedbackCategory>(FeedbackCategory.SERVICE);
  const [content, setContent] = useState('');
  const action = useAction();

  if (booking.status !== BookingStatus.CONFIRMED || !started || !data) return null;
  const locked = mine && mine.visibility !== FeedbackVisibility.VISIBLE;

  const startEdit = () => {
    if (mine) {
      setRating(mine.rating);
      setCategory(mine.category);
      setContent(mine.content);
    }
    setEditing(true);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const body = { rating, category, content: content.trim() };
    const ok = await action.run(async () => {
      if (mine) await editFeedback(mine.id, body);
      else await writeFeedback({ bookingId: booking.id, ...body });
      return true;
    });
    if (ok) {
      setEditing(false);
      await client.invalidateQueries({ queryKey: myKey });
    }
  };

  return (
    <section aria-labelledby="gop-y" className="panel space-y-3 rounded-2xl p-5">
      <h2 id="gop-y" className="text-lg font-medium text-cream">
        Góp ý về rạp {booking.cinema.name}
      </h2>
      {mine && !editing ? (
        <div className="space-y-2 text-sm">
          <p>
            <span className="text-brand" aria-label={`${mine.rating} trên 5 sao`}>
              {stars(mine.rating)}
            </span>{' '}
            · {CATEGORY_LABELS[mine.category]}
          </p>
          <p className="whitespace-pre-line">{mine.content}</p>
          {mine.response && (
            <p className="border-l-2 border-brand pl-3">
              <span className="text-muted-foreground">Rạp trả lời: </span>
              {mine.response}
            </p>
          )}
          {locked ? (
            <p className="text-xs text-muted-foreground">
              Góp ý đang được xem xét, tạm thời không sửa được.
            </p>
          ) : (
            <Button size="sm" variant="outline" onClick={startEdit}>
              Sửa góp ý
            </Button>
          )}
        </div>
      ) : !mine && !editing ? (
        <Button variant="outline" onClick={startEdit}>
          Viết góp ý
        </Button>
      ) : (
        <form onSubmit={(e) => void submit(e)} className="space-y-3">
          <div className="flex flex-wrap gap-3">
            <Select
              aria-label="Số sao"
              value={rating}
              onChange={(e) => setRating(Number(e.target.value))}
              className="w-32"
            >
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>
                  {n} sao
                </option>
              ))}
            </Select>
            <Select
              aria-label="Chủ đề"
              value={category}
              onChange={(e) => setCategory(e.target.value as FeedbackCategory)}
              className="w-44"
            >
              {Object.values(FeedbackCategory).map((value) => (
                <option key={value} value={value}>
                  {CATEGORY_LABELS[value]}
                </option>
              ))}
            </Select>
          </div>
          <Textarea
            aria-label="Nội dung góp ý"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            minLength={10}
            maxLength={2000}
            required
            rows={4}
          />
          <FormAlert message={action.error} />
          <div className="flex gap-2">
            <Button type="submit" disabled={action.busy}>
              Gửi
            </Button>
            <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
              Hủy
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}

/** UC-M12: visible feedback of the cinema and the cinema's responses. */
export function CinemaFeedbackList({ cinemaId }: { cinemaId: string }) {
  const { data } = useQuery({
    queryKey: ['cinemas', cinemaId, 'feedback'],
    queryFn: () => listCinemaFeedback(cinemaId),
  });
  if (!data?.length) return null;
  return (
    <section aria-labelledby="gop-y-rap" className="space-y-4 pt-16">
      <h2 id="gop-y-rap" className="text-2xl font-semibold text-cream">
        Khách nói gì về rạp
      </h2>
      <ul className="grid gap-4 md:grid-cols-2">
        {data.slice(0, 10).map((row) => (
          <li key={row.id} className="panel space-y-2 rounded-2xl p-5 text-sm">
            <p>
              <span className="text-brand" aria-label={`${row.rating} trên 5 sao`}>
                {stars(row.rating)}
              </span>{' '}
              · {row.authorName} · {cinemaDate(row.createdAt).split('-').reverse().join('/')}
            </p>
            <p className="whitespace-pre-line">{row.content}</p>
            {row.response && (
              <p className="border-l-2 border-brand pl-3 text-muted-foreground">
                Rạp: {row.response}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** `PUT /me/manager-pin`: the 6-digit PIN that approves refunds, reprints, discounts, shift closes. */
export function ManagerPinForm() {
  const [currentPassword, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [done, setDone] = useState(false);
  const action = useAction();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setDone(false);
        const body: SetManagerPinRequest = { currentPassword, pin };
        void action
          .run(() => apiClient.put('/me/manager-pin', body))
          .then((ok) => {
            setPin('');
            setPassword('');
            if (ok) setDone(true);
          });
      }}
      className="flex flex-wrap items-end gap-3"
    >
      <label className="space-y-1 text-sm">
        <span className="block text-muted-foreground">Mật khẩu hiện tại</span>
        <Input
          type="password"
          autoComplete="current-password"
          required
          value={currentPassword}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      <PinInput value={pin} onChange={setPin} label="Mã PIN mới (6 số)" />
      <Button type="submit" disabled={action.busy || pin.length !== 6}>
        Lưu mã PIN
      </Button>
      <div className="w-full">
        <FormAlert message={action.error} />
        {done && (
          <p role="status" className="text-sm text-muted-foreground">
            Đã lưu mã PIN quản lý.
          </p>
        )}
      </div>
    </form>
  );
}
