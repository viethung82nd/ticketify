import { zodResolver } from '@hookform/resolvers/zod';
import {
  CinemaErrorCode,
  type CreateRoomRequest,
  createRoomRequestSchema,
  ROOM_LIMITS,
  RoomErrorCode,
  RoomFormat,
} from '@ticketify/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { type FieldPath, useForm, useWatch } from 'react-hook-form';
import { Link, useNavigate } from 'react-router';
import { AdminShell } from '@/components/admin/admin-shell';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { FormAlert } from '@/features/auth/auth-card';
import { catalogErrorMessage, errorCodeOf, errorFieldsOf } from '@/features/catalog/catalog-errors';
import { useWorkspace } from '@/features/cinemas/workspace';
import { useAdminCinemas } from '@/features/cinemas/cinemas-api';
import { createRoom } from '@/features/rooms/rooms-api';
import { roomKeys } from '@/features/rooms/use-rooms';
import { ROOM_FORMAT_LABELS } from '@/features/rooms/room-format';

const FORM_FIELDS: FieldPath<CreateRoomRequest>[] = ['name', 'format', 'rows', 'cols'];
const isFormField = (field: string): field is FieldPath<CreateRoomRequest> =>
  (FORM_FIELDS as string[]).includes(field);

/** Messages for fields the API refused with 400 (same limits as the zod schema). */
const FIELD_MESSAGES: Record<FieldPath<CreateRoomRequest>, string> = {
  cinemaId: 'Vui lòng chọn rạp',
  name: `Tên phòng từ 1 đến ${ROOM_LIMITS.nameMax} ký tự`,
  format: 'Định dạng phòng không hợp lệ',
  rows: `Số hàng từ ${ROOM_LIMITS.rowsMin} đến ${ROOM_LIMITS.rowsMax}`,
  cols: `Số cột từ ${ROOM_LIMITS.colsMin} đến ${ROOM_LIMITS.colsMax}`,
};

export function NewRoomPage() {
  const navigate = useNavigate();
  const { api, pages, cinemaId } = useWorkspace();
  // The platform admin picks the cinema; a manager's cinema comes from the page address.
  const cinemas = useAdminCinemas(!cinemaId);
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<CreateRoomRequest>({
    resolver: zodResolver(createRoomRequestSchema),
    defaultValues: { name: '', format: RoomFormat.F2D, rows: 10, cols: 12 },
  });
  const [rows, cols] = useWatch({ control, name: ['rows', 'cols'] });
  const seatCount = Number.isInteger(rows) && Number.isInteger(cols) ? rows * cols : null;

  const onSubmit = async (values: CreateRoomRequest) => {
    setFormError(null);
    try {
      const room = await createRoom(api, values);
      await queryClient.invalidateQueries({ queryKey: roomKeys.all });
      await navigate(`${pages}/rooms/${room.id}`);
    } catch (error) {
      if (errorCodeOf(error) === CinemaErrorCode.CINEMA_REQUIRED) {
        setError('cinemaId', { message: FIELD_MESSAGES.cinemaId });
        return;
      }
      if (errorCodeOf(error) === RoomErrorCode.ROOM_NAME_TAKEN) {
        setError('name', { message: catalogErrorMessage(error) });
        return;
      }
      const fields = errorFieldsOf(error).filter(isFormField);
      for (const field of fields) setError(field, { message: FIELD_MESSAGES[field] });
      setFormError(catalogErrorMessage(error));
    }
  };

  return (
    <AdminShell
      title="Thêm phòng"
      description="Mọi ghế được tạo là ghế thường và đang bật. Sửa loại ghế ở bước tiếp theo."
    >
      <form
        noValidate
        onSubmit={(e) => void handleSubmit(onSubmit)(e)}
        className="max-w-xl space-y-5 rounded-2xl border border-line/10 bg-surface p-6"
      >
        <FormAlert message={formError} />
        {!cinemaId && (
          <FormField label="Rạp" error={errors.cinemaId}>
            <Select {...register('cinemaId', { setValueAs: (v: string) => v || undefined })}>
              <option value="">— Chọn rạp —</option>
              {(cinemas.data ?? []).map((cinema) => (
                <option key={cinema.id} value={cinema.id}>
                  {cinema.name} ({cinema.code})
                </option>
              ))}
            </Select>
          </FormField>
        )}
        <FormField label="Tên phòng" error={errors.name}>
          <Input
            placeholder="Ví dụ: Phòng 2"
            maxLength={ROOM_LIMITS.nameMax}
            {...register('name')}
          />
        </FormField>
        <FormField
          label="Định dạng"
          error={errors.format}
          hint="Dùng để tính giá vé theo bảng giá."
        >
          <Select {...register('format')}>
            {Object.values(RoomFormat).map((value) => (
              <option key={value} value={value}>
                {ROOM_FORMAT_LABELS[value]}
              </option>
            ))}
          </Select>
        </FormField>
        <div className="grid gap-5 sm:grid-cols-2">
          <FormField
            label="Số hàng"
            error={errors.rows}
            hint={`Từ ${ROOM_LIMITS.rowsMin} đến ${ROOM_LIMITS.rowsMax} (hàng A–Z).`}
          >
            <Input
              type="number"
              inputMode="numeric"
              min={ROOM_LIMITS.rowsMin}
              max={ROOM_LIMITS.rowsMax}
              {...register('rows', { valueAsNumber: true })}
            />
          </FormField>
          <FormField
            label="Số cột"
            error={errors.cols}
            hint={`Từ ${ROOM_LIMITS.colsMin} đến ${ROOM_LIMITS.colsMax} ghế mỗi hàng.`}
          >
            <Input
              type="number"
              inputMode="numeric"
              min={ROOM_LIMITS.colsMin}
              max={ROOM_LIMITS.colsMax}
              {...register('cols', { valueAsNumber: true })}
            />
          </FormField>
        </div>
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {seatCount === null ? ' ' : `Phòng sẽ có ${seatCount} ghế.`}
        </p>
        <div className="flex gap-2">
          <Button
            type="submit"
            disabled={isSubmitting}
            className="h-11 rounded-xl px-5 font-semibold"
          >
            {isSubmitting && <Loader2 className="animate-spin" aria-hidden />}
            Tạo phòng
          </Button>
          <Button asChild variant="outline" className="h-11 rounded-xl px-5">
            <Link to={`${pages}/rooms`}>Hủy</Link>
          </Button>
        </div>
      </form>
    </AdminShell>
  );
}
