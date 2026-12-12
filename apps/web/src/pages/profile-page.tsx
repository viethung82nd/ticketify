import {
  LOYALTY,
  LoyaltyReason,
  MemberTier,
  type Profile,
  Role,
  formatVnd,
} from '@ticketify/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Award, KeyRound, Loader2, Mail, UserRound } from 'lucide-react';
import { type FormEvent, type ReactNode, useState } from 'react';
import { ErrorState } from '@/components/catalog/query-states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useCinemas } from '@/features/cinemas/cinemas-api';
import { useAuthStore } from '@/features/auth/auth-store';
import { ManagerPinForm } from '@/features/cinema-ops/customer-feedback';
import {
  changePassword,
  profileKeys,
  requestEmailChange,
  updateProfile,
  usePoints,
  useProfile,
  verifyEmailChange,
} from '@/features/profile/profile-api';
import { profileErrorMessage } from '@/features/profile/profile-errors';
import { cinemaDate } from '@/lib/cinema-time';
import { usePageTitle } from '@/lib/page-title';

const TIER_LABELS: Record<MemberTier, string> = {
  [MemberTier.MEMBER]: 'Thành viên',
  [MemberTier.VIP]: 'VIP',
  [MemberTier.VVIP]: 'VVIP',
};

const REASON_LABELS: Record<LoyaltyReason, string> = {
  [LoyaltyReason.EARN]: 'Tích điểm',
  [LoyaltyReason.REDEEM]: 'Dùng điểm',
  [LoyaltyReason.REFUND]: 'Hoàn điểm',
  [LoyaltyReason.EXPIRE]: 'Hết hạn',
  [LoyaltyReason.ADJUST]: 'Điều chỉnh',
};

function Card({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-4 panel rounded-2xl p-5">
      <h2 className="flex items-center gap-2 text-lg font-semibold text-cream">
        {icon}
        {title}
      </h2>
      {children}
    </section>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid gap-1 text-sm">
      <span className="text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function Result({ error, done }: { error: unknown; done?: string | false }) {
  if (error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {profileErrorMessage(error)}
      </p>
    );
  }
  return done ? (
    <p role="status" className="text-sm text-brand">
      {done}
    </p>
  ) : null;
}

function ProfileForm({ profile, customer }: { profile: Profile; customer: boolean }) {
  const queryClient = useQueryClient();
  const [fullName, setFullName] = useState(profile.fullName);
  const [dateOfBirth, setDateOfBirth] = useState(profile.dateOfBirth ?? '');
  const [phone, setPhone] = useState(profile.phone ?? '');
  const [favoriteCinemaId, setFavoriteCinemaId] = useState(profile.favoriteCinemaId ?? '');
  const cinemas = useCinemas();
  const [currentPassword, setCurrentPassword] = useState('');
  const phoneChanged = (phone.trim() || null) !== profile.phone;
  const save = useMutation({
    mutationFn: () =>
      updateProfile({
        fullName,
        dateOfBirth: dateOfBirth || null,
        favoriteCinemaId: favoriteCinemaId || null,
        ...(phoneChanged ? { phone: phone.trim() || null, currentPassword } : {}),
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(profileKeys.profile, updated);
      setCurrentPassword('');
    },
  });
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate();
  };
  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-3 sm:grid-cols-2">
      <Field label="Họ tên">
        <Input value={fullName} onChange={(e) => setFullName(e.target.value)} />
      </Field>
      <Field label="Ngày sinh">
        <Input type="date" value={dateOfBirth} onChange={(e) => setDateOfBirth(e.target.value)} />
      </Field>
      {customer && (
        <Field label="Rạp yêu thích (lịch chiếu mặc định)">
          <Select value={favoriteCinemaId} onChange={(e) => setFavoriteCinemaId(e.target.value)}>
            <option value="">Không chọn</option>
            {cinemas.data?.map((cinema) => (
              <option key={cinema.id} value={cinema.id}>
                {cinema.name}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field label="Số điện thoại">
        <Input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
      </Field>
      {phoneChanged && (
        <Field label="Mật khẩu hiện tại (để đổi số điện thoại)">
          <Input
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
          />
        </Field>
      )}
      <div className="space-y-2 sm:col-span-2">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending && <Loader2 className="animate-spin" aria-hidden />}
          Lưu thông tin
        </Button>
        <Result error={save.error} done={save.isSuccess && 'Đã lưu.'} />
      </div>
    </form>
  );
}

function PasswordForm() {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const save = useMutation({
    mutationFn: () => changePassword({ currentPassword, newPassword }),
    onSuccess: () => {
      setCurrentPassword('');
      setNewPassword('');
    },
  });
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
      className="grid gap-3 sm:grid-cols-2"
    >
      <Field label="Mật khẩu hiện tại">
        <Input
          type="password"
          autoComplete="current-password"
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
        />
      </Field>
      <Field label="Mật khẩu mới (ít nhất 8 ký tự)">
        <Input
          type="password"
          autoComplete="new-password"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
        />
      </Field>
      <div className="space-y-2 sm:col-span-2">
        <Button
          type="submit"
          disabled={save.isPending || !currentPassword || newPassword.length < 8}
        >
          Đổi mật khẩu
        </Button>
        <Result
          error={save.error}
          done={save.isSuccess && 'Đã đổi mật khẩu. Các thiết bị khác sẽ phải đăng nhập lại.'}
        />
      </div>
    </form>
  );
}

function EmailChange({ email }: { email: string }) {
  const queryClient = useQueryClient();
  const [newEmail, setNewEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [code, setCode] = useState('');
  const request = useMutation({
    mutationFn: () => requestEmailChange({ newEmail, currentPassword }),
  });
  const verify = useMutation({
    mutationFn: () => verifyEmailChange({ code }),
    onSuccess: (updated) => {
      queryClient.setQueryData(profileKeys.profile, updated);
      useAuthStore.setState((state) => ({
        user: state.user ? { ...state.user, email: updated.email } : state.user,
      }));
      request.reset();
      setCode('');
      setNewEmail('');
      setCurrentPassword('');
    },
  });

  if (request.isSuccess) {
    return (
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          verify.mutate();
        }}
        className="space-y-3"
      >
        <p className="text-sm text-muted-foreground">
          Đã gửi mã 6 chữ số tới <strong className="text-cream">{newEmail}</strong>. Mã có hiệu lực
          đến {new Date(request.data.expiresAt).toLocaleTimeString('vi-VN')}.
        </p>
        <Field label="Mã xác nhận">
          <Input
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className="w-40 tracking-widest"
          />
        </Field>
        <div className="flex gap-2">
          <Button type="submit" disabled={verify.isPending || code.length !== 6}>
            Xác nhận
          </Button>
          <Button type="button" variant="ghost" onClick={() => request.reset()}>
            Hủy
          </Button>
        </div>
        <Result error={verify.error} />
      </form>
    );
  }
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        request.mutate();
      }}
      className="grid gap-3 sm:grid-cols-2"
    >
      <p className="text-sm text-muted-foreground sm:col-span-2">
        Email hiện tại: <span className="text-cream">{email}</span>. Mã xác nhận được gửi tới email
        mới.
      </p>
      <Field label="Email mới">
        <Input type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
      </Field>
      <Field label="Mật khẩu hiện tại">
        <Input
          type="password"
          autoComplete="current-password"
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
        />
      </Field>
      <div className="space-y-2 sm:col-span-2">
        <Button type="submit" disabled={request.isPending || !newEmail || !currentPassword}>
          Gửi mã xác nhận
        </Button>
        <Result error={request.error} />
      </div>
    </form>
  );
}

function PointsCard() {
  const { data, isPending, error, refetch } = usePoints();
  if (isPending)
    return (
      <div
        role="status"
        aria-label="Đang tải điểm"
        className="h-40 animate-pulse rounded-xl bg-line/5"
      />
    );
  if (!data) return <ErrorState error={error} onRetry={() => void refetch()} />;
  return (
    <Card
      title="Điểm thưởng và hạng thành viên"
      icon={<Award className="size-5 text-muted-foreground" strokeWidth={1.5} aria-hidden />}
    >
      <div className="flex flex-wrap gap-6">
        <div>
          <p className="text-xs text-muted-foreground">Hạng</p>
          <p className="text-2xl font-semibold text-brand">{TIER_LABELS[data.tier]}</p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">Điểm</p>
          <p className="text-2xl font-semibold text-cream tabular-nums">
            {formatVnd(data.balance)}
          </p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">Tổng chi tiêu</p>
          <p className="text-2xl font-semibold text-cream tabular-nums">
            {formatVnd(data.lifetimeSpend)} ₫
          </p>
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        Mỗi {formatVnd(LOYALTY.vndPerPoint)} ₫ thanh toán được 1 điểm.{' '}
        {data.nextTier
          ? `Chi thêm ${formatVnd(data.nextTier.remaining)} ₫ để lên hạng ${TIER_LABELS[data.nextTier.tier]}.`
          : 'Bạn đang ở hạng cao nhất.'}
      </p>
      {data.entries.length > 0 && (
        <ul className="divide-y divide-line/5 text-sm">
          {data.entries.map((entry) => (
            <li key={entry.id} className="flex justify-between gap-3 py-2">
              <span className="text-muted-foreground">
                {cinemaDate(entry.createdAt)} · {REASON_LABELS[entry.reason]}
                {entry.bookingCode && <span className="font-mono"> · {entry.bookingCode}</span>}
              </span>
              <span
                className={
                  entry.delta > 0 ? 'text-brand tabular-nums' : 'text-destructive tabular-nums'
                }
              >
                {entry.delta > 0 ? '+' : ''}
                {formatVnd(entry.delta)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** `/me/profile` (UC-C02): profile, password, email change by OTP, points and tier. */
export function ProfilePage() {
  usePageTitle('Tài khoản');
  const { data, isPending, error, refetch } = useProfile();
  const role = useAuthStore((state) => state.user?.role);
  // Points, tier and a favourite cinema are a customer's; staff and managers do not book here.
  const customer = role === Role.USER;
  return (
    <section className="mx-auto max-w-3xl space-y-6 px-4 py-10 sm:px-6">
      <header className="flex items-center gap-3">
        <UserRound className="size-6 text-muted-foreground" strokeWidth={1.5} aria-hidden />
        <h1 className="text-3xl leading-tight font-semibold tracking-[-0.02em] text-cream sm:text-4xl">
          Tài khoản
        </h1>
      </header>
      {customer && <PointsCard />}
      {isPending ? (
        <div
          role="status"
          aria-label="Đang tải hồ sơ"
          className="h-64 animate-pulse rounded-xl bg-line/5"
        />
      ) : !data ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <>
          <Card
            title="Thông tin cá nhân"
            icon={
              <UserRound className="size-5 text-muted-foreground" strokeWidth={1.5} aria-hidden />
            }
          >
            <ProfileForm key={data.id} profile={data} customer={customer} />
          </Card>
          <Card
            title="Đổi email"
            icon={<Mail className="size-5 text-muted-foreground" strokeWidth={1.5} aria-hidden />}
          >
            <EmailChange email={data.email} />
          </Card>
          <Card
            title="Đổi mật khẩu"
            icon={
              <KeyRound className="size-5 text-muted-foreground" strokeWidth={1.5} aria-hidden />
            }
          >
            <PasswordForm />
          </Card>
          {(role === Role.CINEMA_MANAGER || role === Role.ADMIN) && (
            <Card
              title="Mã PIN quản lý"
              icon={
                <KeyRound className="size-5 text-muted-foreground" strokeWidth={1.5} aria-hidden />
              }
            >
              <ManagerPinForm />
            </Card>
          )}
        </>
      )}
    </section>
  );
}
