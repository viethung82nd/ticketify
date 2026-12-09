import {
  DayType,
  formatVnd,
  PRICE_RULE_LIMITS,
  type PriceRule,
  type PriceRuleRequest,
  priceRuleRequestSchema,
  PriceRuleErrorCode,
  RoomFormat,
  SeatType,
  TIME_SLOT_BOUNDS,
  TIME_SLOT_ORDER,
  TimeSlot,
} from '@ticketify/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { EmptyState, ErrorState } from '@/components/catalog/query-states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { TableScroll } from '@/components/ui/table-scroll';
import { FormAlert } from '@/features/auth/auth-card';
import { catalogErrorMessage, errorCodeOf } from '@/features/catalog/catalog-errors';
import { useAdminCinemas } from '@/features/cinemas/cinemas-api';
import { ROOM_FORMAT_LABELS } from '@/features/rooms/room-format';
import {
  createPriceRule,
  deletePriceRule,
  priceRuleKeys,
  updatePriceRule,
  usePriceRules,
} from './pricing-api';

const SEAT_LABELS: Record<SeatType, string> = {
  [SeatType.STANDARD]: 'Thường',
  [SeatType.VIP]: 'VIP',
  [SeatType.COUPLE]: 'Sweetbox (đôi)',
};
const DAY_LABELS: Record<DayType, string> = {
  [DayType.WEEKDAY]: 'Ngày thường',
  [DayType.WEEKEND]: 'Cuối tuần',
  [DayType.HOLIDAY]: 'Ngày lễ',
};
const SLOT_LABELS: Record<TimeSlot, string> = {
  [TimeSlot.MORNING]: `Sáng (từ ${TIME_SLOT_BOUNDS.MORNING})`,
  [TimeSlot.AFTERNOON]: `Chiều (từ ${TIME_SLOT_BOUNDS.AFTERNOON})`,
  [TimeSlot.PRIME]: `Giờ vàng (từ ${TIME_SLOT_BOUNDS.PRIME})`,
  [TimeSlot.LATE_NIGHT]: `Khuya (từ ${TIME_SLOT_BOUNDS.LATE_NIGHT})`,
};

/** Index = `dayOfWeek` (0 = Sunday), as the API and `Date#getDay()` count. */
const WEEKDAY_LABELS = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
/** Monday first, as Vietnamese calendars list the week. */
const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

const ANY = '';

const MESSAGES: Partial<Record<string, string>> = {
  [PriceRuleErrorCode.PRICE_RULE_CONFLICT]:
    'Đã có luật đang bật cùng điều kiện và cùng độ ưu tiên trong khoảng ngày này. Đổi độ ưu tiên hoặc khoảng ngày.',
  [PriceRuleErrorCode.INVALID_DATE_RANGE]: 'Ngày kết thúc phải từ ngày bắt đầu trở đi.',
  CINEMA_NOT_FOUND: 'Rạp này không còn tồn tại. Tải lại trang rồi chọn lại.',
};
const messageOf = (error: unknown) => {
  const code = errorCodeOf(error);
  return (code && MESSAGES[code]) ?? catalogErrorMessage(error);
};

interface Draft {
  name: string;
  cinemaId: string;
  dayOfWeek: string;
  membersOnly: boolean;
  roomFormat: string;
  seatType: string;
  dayType: string;
  timeSlot: string;
  price: string;
  priority: string;
  validFrom: string;
  validTo: string;
}

const emptyDraft = (): Draft => ({
  name: '',
  cinemaId: ANY,
  dayOfWeek: ANY,
  membersOnly: false,
  roomFormat: ANY,
  seatType: ANY,
  dayType: ANY,
  timeSlot: ANY,
  price: '',
  priority: '0',
  validFrom: new Date().toISOString().slice(0, 10),
  validTo: '',
});

const orNull = <T extends string>(value: string): T | null => (value === ANY ? null : (value as T));

function condition(rule: PriceRule, cinemaNames: ReadonlyMap<string, string>): string {
  const parts = [
    rule.cinemaId && (cinemaNames.get(rule.cinemaId) ?? 'Một rạp'),
    rule.dayOfWeek !== null && WEEKDAY_LABELS[rule.dayOfWeek],
    rule.membersOnly && 'Thành viên (online)',
    rule.roomFormat && ROOM_FORMAT_LABELS[rule.roomFormat],
    rule.seatType && SEAT_LABELS[rule.seatType],
    rule.dayType && DAY_LABELS[rule.dayType],
    rule.timeSlot && SLOT_LABELS[rule.timeSlot],
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : 'Mọi suất';
}

function AddRuleForm({ cinemas }: { cinemas: readonly { id: string; name: string }[] }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [error, setError] = useState<string | null>(null);
  const set = (key: Exclude<keyof Draft, 'membersOnly'>) => (value: string) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const mutation = useMutation({
    mutationFn: (body: PriceRuleRequest) => createPriceRule(body),
    onSuccess: async () => {
      setDraft(emptyDraft());
      await queryClient.invalidateQueries({ queryKey: priceRuleKeys.all });
    },
    onError: (err) => setError(messageOf(err)),
  });

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const parsed = priceRuleRequestSchema.safeParse({
      name: draft.name,
      cinemaId: orNull(draft.cinemaId),
      dayOfWeek: draft.dayOfWeek === ANY ? null : Number(draft.dayOfWeek),
      membersOnly: draft.membersOnly,
      roomFormat: orNull(draft.roomFormat),
      seatType: orNull(draft.seatType),
      dayType: orNull(draft.dayType),
      timeSlot: orNull(draft.timeSlot),
      price: Number(draft.price),
      priority: Number(draft.priority),
      validFrom: draft.validFrom,
      validTo: draft.validTo || null,
      isActive: true,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Dữ liệu chưa hợp lệ.');
      return;
    }
    mutation.mutate(parsed.data);
  };

  const field = 'space-y-1.5 text-sm';
  return (
    <form
      onSubmit={onSubmit}
      className="space-y-4 rounded-2xl border border-line/10 bg-surface p-5"
      aria-label="Thêm luật giá"
    >
      <FormAlert message={error} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className={`${field} sm:col-span-2`}>
          <span className="font-medium text-cream">Tên luật</span>
          <Input
            value={draft.name}
            maxLength={PRICE_RULE_LIMITS.nameMax}
            onChange={(e) => set('name')(e.target.value)}
          />
        </label>
        <label className={field}>
          <span className="font-medium text-cream">Giá (₫)</span>
          <Input
            type="number"
            inputMode="numeric"
            value={draft.price}
            onChange={(e) => set('price')(e.target.value)}
          />
        </label>
        <label className={field}>
          <span className="font-medium text-cream">Độ ưu tiên</span>
          <Input
            type="number"
            inputMode="numeric"
            min={PRICE_RULE_LIMITS.priorityMin}
            max={PRICE_RULE_LIMITS.priorityMax}
            value={draft.priority}
            onChange={(e) => set('priority')(e.target.value)}
          />
        </label>
        <label className={field}>
          <span className="font-medium text-cream">Rạp</span>
          <Select value={draft.cinemaId} onChange={(e) => set('cinemaId')(e.target.value)}>
            <option value={ANY}>Mọi rạp</option>
            {cinemas.map((cinema) => (
              <option key={cinema.id} value={cinema.id}>
                {cinema.name}
              </option>
            ))}
          </Select>
        </label>
        <label className={field}>
          <span className="font-medium text-cream">Thứ</span>
          <Select value={draft.dayOfWeek} onChange={(e) => set('dayOfWeek')(e.target.value)}>
            <option value={ANY}>Bất kỳ</option>
            {WEEKDAY_ORDER.map((day) => (
              <option key={day} value={String(day)}>
                {WEEKDAY_LABELS[day]}
              </option>
            ))}
          </Select>
        </label>
        <label className={field}>
          <span className="font-medium text-cream">Định dạng phòng</span>
          <Select value={draft.roomFormat} onChange={(e) => set('roomFormat')(e.target.value)}>
            <option value={ANY}>Bất kỳ</option>
            {Object.values(RoomFormat).map((v) => (
              <option key={v} value={v}>
                {ROOM_FORMAT_LABELS[v]}
              </option>
            ))}
          </Select>
        </label>
        <label className={field}>
          <span className="font-medium text-cream">Loại ghế</span>
          <Select value={draft.seatType} onChange={(e) => set('seatType')(e.target.value)}>
            <option value={ANY}>Bất kỳ</option>
            {Object.values(SeatType).map((v) => (
              <option key={v} value={v}>
                {SEAT_LABELS[v]}
              </option>
            ))}
          </Select>
        </label>
        <label className={field}>
          <span className="font-medium text-cream">Loại ngày</span>
          <Select value={draft.dayType} onChange={(e) => set('dayType')(e.target.value)}>
            <option value={ANY}>Bất kỳ</option>
            {Object.values(DayType).map((v) => (
              <option key={v} value={v}>
                {DAY_LABELS[v]}
              </option>
            ))}
          </Select>
        </label>
        <label className={field}>
          <span className="font-medium text-cream">Khung giờ</span>
          <Select value={draft.timeSlot} onChange={(e) => set('timeSlot')(e.target.value)}>
            <option value={ANY}>Bất kỳ</option>
            {TIME_SLOT_ORDER.map((v) => (
              <option key={v} value={v}>
                {SLOT_LABELS[v]}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex items-center gap-2 self-end pb-2.5 text-sm text-cream sm:col-span-2">
          <input
            type="checkbox"
            className="size-4 accent-brand"
            checked={draft.membersOnly}
            onChange={(e) => setDraft((current) => ({ ...current, membersOnly: e.target.checked }))}
          />
          Chỉ thành viên: chỉ đổi giá bán online, quầy vẫn bán giá thường
        </label>
        <label className={field}>
          <span className="font-medium text-cream">Hiệu lực từ</span>
          <Input
            type="date"
            value={draft.validFrom}
            onChange={(e) => set('validFrom')(e.target.value)}
          />
        </label>
        <label className={field}>
          <span className="font-medium text-cream">Đến (bỏ trống = không hạn)</span>
          <Input
            type="date"
            value={draft.validTo}
            onChange={(e) => set('validTo')(e.target.value)}
          />
        </label>
      </div>
      <Button type="submit" disabled={mutation.isPending} className="h-10 rounded-xl px-4">
        {mutation.isPending ? (
          <Loader2 className="animate-spin" aria-hidden />
        ) : (
          <Plus aria-hidden />
        )}
        Thêm luật
      </Button>
    </form>
  );
}

function RuleRow({
  rule,
  cinemaNames,
}: {
  rule: PriceRule;
  cinemaNames: ReadonlyMap<string, string>;
}) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: priceRuleKeys.all });
  const toggle = useMutation({
    mutationFn: () => updatePriceRule(rule.id, { isActive: !rule.isActive }),
    onSuccess: refresh,
    onError: (err) => setError(messageOf(err)),
  });
  const remove = useMutation({
    mutationFn: () => deletePriceRule(rule.id),
    onSuccess: refresh,
    onError: (err) => setError(messageOf(err)),
  });
  return (
    <tr className="border-t border-line/10 align-top">
      <td className="py-2 pr-3 font-medium text-cream">
        {rule.name}
        {error && <p className="text-xs text-destructive">{error}</p>}
      </td>
      <td className="py-2 pr-3 text-muted-foreground">{condition(rule, cinemaNames)}</td>
      <td className="py-2 pr-3 text-right text-cream tabular-nums">{formatVnd(rule.price)} ₫</td>
      <td className="py-2 pr-3 text-right tabular-nums">{rule.priority}</td>
      <td className="py-2 pr-3 whitespace-nowrap text-muted-foreground">
        {rule.validFrom} → {rule.validTo ?? 'không hạn'}
      </td>
      <td className="py-2 pr-3">
        <Button
          type="button"
          variant="outline"
          className="h-8 rounded-lg px-3 text-xs"
          aria-pressed={rule.isActive}
          disabled={toggle.isPending}
          onClick={() => toggle.mutate()}
        >
          {rule.isActive ? 'Đang bật' : 'Đang tắt'}
        </Button>
      </td>
      <td className="py-2">
        <Button
          type="button"
          variant="ghost"
          className="h-8 rounded-lg px-2"
          aria-label={`Xóa luật ${rule.name}`}
          disabled={remove.isPending}
          onClick={() => {
            if (window.confirm(`Xóa luật “${rule.name}”? Suất đã tạo giữ nguyên giá.`)) {
              remove.mutate();
            }
          }}
        >
          <Trash2 aria-hidden />
        </Button>
      </td>
    </tr>
  );
}

/**
 * Price rules (UC-A06): a rule overrides the seat-type × day-type table for the showtimes it
 * matches. Prices are copied into each showtime when it is created.
 */
export function PriceRulesSection() {
  const { data, isPending, error, refetch } = usePriceRules();
  const cinemas = useAdminCinemas().data ?? [];
  const cinemaNames = new Map(cinemas.map((cinema) => [cinema.id, cinema.name]));
  return (
    <section aria-labelledby="rules-heading" className="space-y-4">
      <div className="space-y-1">
        <h2 id="rules-heading" className="text-xl font-semibold text-cream">
          Luật giá động
        </h2>
        <p className="text-sm text-muted-foreground">
          Luật khớp rạp, thứ trong tuần, định dạng phòng, loại ghế, loại ngày và khung giờ (bỏ trống
          = bất kỳ). Nhiều luật cùng khớp thì luật có độ ưu tiên cao hơn thắng, rồi tới luật cụ thể
          hơn. Không luật nào khớp thì dùng bảng giá ở trên. Giá được chốt vào suất lúc tạo suất,
          nên sửa luật không đổi giá suất đã tạo hay vé đã bán. Luật "chỉ thành viên" chỉ đặt giá
          bán online (khách online luôn đăng nhập nên là thành viên); quầy vẫn bán giá thường.
        </p>
      </div>
      <AddRuleForm cinemas={cinemas} />
      {isPending ? (
        <div
          role="status"
          aria-label="Đang tải"
          className="h-32 animate-pulse rounded-2xl bg-line/5"
        />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data.length === 0 ? (
        <EmptyState title="Chưa có luật giá">Mọi suất đang tính theo bảng giá ở trên.</EmptyState>
      ) : (
        <TableScroll label="Danh sách luật giá">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="pb-2 font-medium">Tên</th>
                <th className="pb-2 font-medium">Điều kiện</th>
                <th className="pb-2 text-right font-medium">Giá</th>
                <th className="pb-2 text-right font-medium">Ưu tiên</th>
                <th className="pb-2 font-medium">Hiệu lực</th>
                <th className="pb-2 font-medium">Trạng thái</th>
                <th className="pb-2">
                  <span className="sr-only">Xóa</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.map((rule) => (
                <RuleRow key={rule.id} rule={rule} cinemaNames={cinemaNames} />
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </section>
  );
}
