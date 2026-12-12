import {
  type CinemaFeedbackView,
  FeedbackModeration,
  FeedbackStatus,
  FeedbackVisibility,
} from '@ticketify/shared';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { useParams } from 'react-router';
import { AdminShell } from '@/components/admin/admin-shell';
import { ErrorState } from '@/components/catalog/query-states';
import { Select } from '@/components/ui/select';
import {
  actOnFeedback,
  type FeedbackAction,
  type FeedbackFilter,
  moderateFeedback,
  useFeedback,
  useModeration,
  useOpsMutation,
} from '@/features/cinema-ops/ops-api';
import { CATEGORY_LABELS, NoteForm, when } from '@/features/cinema-ops/ops-ui';

const STATUS_LABELS: Record<FeedbackStatus, string> = {
  [FeedbackStatus.OPEN]: 'Chưa xử lý',
  [FeedbackStatus.RESPONDED]: 'Đã trả lời',
  [FeedbackStatus.RESOLVED]: 'Đã đóng',
};
const VISIBILITY_LABELS: Record<FeedbackVisibility, string> = {
  [FeedbackVisibility.VISIBLE]: 'Đang hiển thị',
  [FeedbackVisibility.HIDE_REQUESTED]: 'Tạm ẩn, chờ admin',
  [FeedbackVisibility.HIDDEN]: 'Đã ẩn',
};
const ACTIONS: { action: FeedbackAction; label: string; submit: string }[] = [
  { action: 'respond', label: 'Trả lời khách (hiển thị công khai)', submit: 'Gửi trả lời' },
  { action: 'incident', label: 'Ghi sự cố cơ sở vật chất', submit: 'Ghi sự cố' },
  { action: 'resolve', label: 'Ghi chú đóng góp ý', submit: 'Đánh dấu đã xử lý' },
  { action: 'report', label: 'Lý do báo spam / lạm dụng', submit: 'Báo admin' },
  { action: 'hide', label: 'Lý do tạm ẩn', submit: 'Tạm ẩn' },
];

const stars = (rating: number) => `${'★'.repeat(rating)}${'☆'.repeat(5 - rating)}`;

function FeedbackCard({
  feedback,
  children,
}: {
  feedback: CinemaFeedbackView;
  children?: ReactNode;
}) {
  return (
    <article className="space-y-3 rounded-2xl border border-line/10 bg-surface p-5">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-cream">
          <span aria-label={`${feedback.rating} trên 5 sao`} className="text-brand">
            {stars(feedback.rating)}
          </span>{' '}
          · {CATEGORY_LABELS[feedback.category]} · {feedback.authorName} · đơn{' '}
          {feedback.bookingCode}
        </p>
        <p className="text-xs text-muted-foreground">
          {feedback.cinemaName} · {when(feedback.createdAt)} · {STATUS_LABELS[feedback.status]} ·{' '}
          {VISIBILITY_LABELS[feedback.visibility]}
          {feedback.facilityIncident && ' · Sự cố CSVC'}
        </p>
      </header>
      <p className="text-sm whitespace-pre-line">{feedback.content}</p>
      {feedback.response && (
        <p className="border-l-2 border-brand pl-3 text-sm">
          <span className="text-muted-foreground">{feedback.respondedByName}: </span>
          {feedback.response}
        </p>
      )}
      {[
        feedback.incidentNote && `Sự cố: ${feedback.incidentNote}`,
        feedback.reportReason && `Đã báo: ${feedback.reportReason}`,
        feedback.hideReason && `Lý do ẩn: ${feedback.hideReason}`,
        feedback.moderationNote && `Admin: ${feedback.moderationNote}`,
      ]
        .filter(Boolean)
        .map((line) => (
          <p key={line as string} className="text-xs text-muted-foreground">
            {line}
          </p>
        ))}
      {children}
    </article>
  );
}

function ManagerActions({
  cinemaId,
  feedback,
}: {
  cinemaId: string;
  feedback: CinemaFeedbackView;
}) {
  const [open, setOpen] = useState<FeedbackAction | ''>('');
  const act = useOpsMutation(cinemaId, (note: string) =>
    actOnFeedback(cinemaId, feedback.id, open as FeedbackAction, note),
  );
  if (feedback.status === FeedbackStatus.RESOLVED) return null;
  const chosen = ACTIONS.find((a) => a.action === open);
  return (
    <div className="space-y-2">
      <Select
        aria-label="Thao tác"
        value={open}
        onChange={(e) => setOpen(e.target.value as FeedbackAction | '')}
        className="h-9 w-56"
      >
        <option value="">Thao tác…</option>
        {ACTIONS.filter(
          (a) => a.action !== 'hide' || feedback.visibility === FeedbackVisibility.VISIBLE,
        ).map((a) => (
          <option key={a.action} value={a.action}>
            {a.submit}
          </option>
        ))}
      </Select>
      {chosen && (
        <NoteForm
          key={chosen.action}
          label={chosen.label}
          submit={chosen.submit}
          onSubmit={async (note) => {
            await act.mutateAsync(note);
            setOpen('');
          }}
        />
      )}
    </div>
  );
}

/** `/manager/cinemas/:cinemaId/feedback` (UC-M12): low ratings first. */
export function ManagerFeedbackPage() {
  const { cinemaId = '' } = useParams();
  const [filter, setFilter] = useState<FeedbackFilter>({});
  const { data, error, refetch } = useFeedback(cinemaId, filter);
  return (
    <AdminShell
      title="Góp ý của khách"
      description="Điểm thấp hiện trước. Trả lời, ghi sự cố, đóng hoặc báo admin."
    >
      <div className="space-y-4 pb-10">
        <div className="flex flex-wrap gap-3">
          <Select
            aria-label="Lọc theo số sao"
            value={filter.rating ?? ''}
            onChange={(e) =>
              setFilter({ ...filter, rating: e.target.value ? Number(e.target.value) : undefined })
            }
            className="w-36"
          >
            <option value="">Mọi số sao</option>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n} sao
              </option>
            ))}
          </Select>
          <Select
            aria-label="Lọc theo trạng thái"
            value={filter.status ?? ''}
            onChange={(e) =>
              setFilter({
                ...filter,
                status: (e.target.value || undefined) as FeedbackStatus | undefined,
              })
            }
            className="w-40"
          >
            <option value="">Mọi trạng thái</option>
            {Object.values(FeedbackStatus).map((value) => (
              <option key={value} value={value}>
                {STATUS_LABELS[value]}
              </option>
            ))}
          </Select>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={filter.incident ?? false}
              onChange={(e) => setFilter({ ...filter, incident: e.target.checked || undefined })}
            />
            Chỉ sự cố CSVC
          </label>
        </div>
        {error ? (
          <ErrorState error={error} onRetry={() => void refetch()} />
        ) : data?.length === 0 ? (
          <p className="text-sm text-muted-foreground">Chưa có góp ý.</p>
        ) : (
          data?.map((feedback) => (
            <FeedbackCard key={feedback.id} feedback={feedback}>
              <ManagerActions cinemaId={cinemaId} feedback={feedback} />
            </FeedbackCard>
          ))
        )}
      </div>
    </AdminShell>
  );
}

/** `/admin/cinema-feedback` (UC-M12): reported and hide-requested feedback of every cinema. */
export function AdminFeedbackModerationPage() {
  const { data, error, refetch } = useModeration();
  const client = useQueryClient();
  return (
    <AdminShell
      title="Kiểm duyệt góp ý rạp"
      description="Góp ý bị quản lý rạp báo cáo hoặc tạm ẩn."
    >
      <div className="space-y-4 pb-10">
        {error ? (
          <ErrorState error={error} onRetry={() => void refetch()} />
        ) : data?.length === 0 ? (
          <p className="text-sm text-muted-foreground">Không có góp ý cần kiểm duyệt.</p>
        ) : (
          data?.map((feedback) => (
            <FeedbackCard key={feedback.id} feedback={feedback}>
              <div className="grid gap-4 sm:grid-cols-2">
                {[FeedbackModeration.HIDE, FeedbackModeration.RESTORE].map((action) => (
                  <NoteForm
                    key={action}
                    label={
                      action === FeedbackModeration.HIDE ? 'Ẩn hẳn: ghi chú' : 'Khôi phục: ghi chú'
                    }
                    submit={action === FeedbackModeration.HIDE ? 'Ẩn' : 'Khôi phục'}
                    onSubmit={async (note) => {
                      await moderateFeedback(feedback.id, { action, note });
                      await client.invalidateQueries({
                        queryKey: ['admin', 'feedback-moderation'],
                      });
                    }}
                  />
                ))}
              </div>
            </FeedbackCard>
          ))
        )}
      </div>
    </AdminShell>
  );
}
