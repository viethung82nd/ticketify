import { zodResolver } from '@hookform/resolvers/zod';
import {
  AgeRating,
  type AdminMovie,
  CATALOG_LIMITS,
  CatalogErrorCode,
  endDateIssue,
  endNotBeforeRelease,
  type MovieImageKind,
  movieFieldsSchema,
  MovieStatus,
  slugSchema,
  type UpdateMovieRequest,
} from '@ticketify/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { Controller, type FieldPath, useForm, useWatch } from 'react-hook-form';
import { Link, useNavigate, useParams } from 'react-router';
import { z } from 'zod';
import { AdminShell } from '@/components/admin/admin-shell';
import { EmptyState, ErrorState } from '@/components/catalog/query-states';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { FormAlert } from '@/features/auth/auth-card';
import { createMovie, updateMovie } from '@/features/catalog/catalog-api';
import { catalogErrorMessage, errorCodeOf, errorFieldsOf } from '@/features/catalog/catalog-errors';
import { apiErrorOf } from '@/lib/api-error';
import { AGE_RATING_LABELS, STATUS_LABELS } from '@/features/catalog/movie-labels';
import { ImageUploader } from '@/features/catalog/image-uploader';
import { catalogKeys, useAdminMovie, useGenres } from '@/features/catalog/use-catalog';

/**
 * Create schema + the slug, which only the edit form shows. The cast is typed one name per line
 * and sent as a list.
 */
const movieFormSchema = movieFieldsSchema
  .omit({ cast: true })
  .extend({ slug: slugSchema.optional(), castText: z.string().optional() })
  .refine(endNotBeforeRelease, endDateIssue);
type MovieFormInput = z.input<typeof movieFormSchema>;
type MovieFormValues = z.output<typeof movieFormSchema>;

const FORM_FIELDS: FieldPath<MovieFormInput>[] = [
  'title',
  'originalTitle',
  'slug',
  'synopsis',
  'duration',
  'ageRating',
  'status',
  'releaseDate',
  'genreIds',
  'posterKey',
  'backdropKey',
  'director',
  'castText',
  'language',
  'subtitle',
  'trailerUrl',
  'endDate',
  'ticketSurcharge',
];
const isFormField = (field: string): field is FieldPath<MovieFormInput> =>
  (FORM_FIELDS as string[]).includes(field);

/** Field that an API error code is about, if any. */
const FIELD_OF_CODE: Partial<Record<string, FieldPath<MovieFormInput>>> = {
  [CatalogErrorCode.SLUG_TAKEN]: 'slug',
  [CatalogErrorCode.INVALID_GENRES]: 'genreIds',
  [CatalogErrorCode.POSTER_NOT_UPLOADED]: 'posterKey',
  [CatalogErrorCode.BACKDROP_NOT_UPLOADED]: 'backdropKey',
  [CatalogErrorCode.INVALID_DATE_RANGE]: 'endDate',
};

const castOf = (text: string | undefined): string[] =>
  (text ?? '')
    .split('\n')
    .map((name) => name.trim())
    .filter(Boolean);

/** Blank optional text is sent as null so the API clears it. */
const orNull = (value: string | null | undefined) => (value ? value : null);

/** Details of a 409 MOVIE_HAS_OPEN_SHOWTIMES. */
const openShowtimesSchema = z.object({
  openShowtimeCount: z.number(),
  firstStartsAt: z.string(),
});

/** Uploads in progress, by image; saving waits for all of them. */
type Uploading = Record<MovieImageKind, boolean>;

function MovieForm({ movie }: { movie?: AdminMovie }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const genres = useGenres();
  const [formError, setFormError] = useState<string | null>(null);
  const [uploading, setUploading] = useState<Uploading>({ poster: false, backdrop: false });
  const uploadingFor = (kind: MovieImageKind) => (busy: boolean) =>
    setUploading((current) => ({ ...current, [kind]: busy }));
  const anyUploading = uploading.poster || uploading.backdrop;

  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<MovieFormInput, unknown, MovieFormValues>({
    resolver: zodResolver(movieFormSchema),
    defaultValues: movie
      ? {
          title: movie.title,
          originalTitle: movie.originalTitle ?? '',
          slug: movie.slug,
          synopsis: movie.synopsis ?? '',
          duration: movie.duration,
          ageRating: movie.ageRating,
          status: movie.status,
          releaseDate: movie.releaseDate,
          genreIds: movie.genres.map((genre) => genre.id),
          posterKey: movie.posterKey,
          backdropKey: movie.backdropKey,
          director: movie.director ?? '',
          castText: movie.cast.join('\n'),
          language: movie.language ?? '',
          subtitle: movie.subtitle ?? '',
          trailerUrl: movie.trailerUrl ?? '',
          endDate: movie.endDate ?? '',
          ticketSurcharge: movie.ticketSurcharge,
        }
      : {
          originalTitle: '',
          synopsis: '',
          status: MovieStatus.COMING_SOON,
          genreIds: [],
          posterKey: null,
          backdropKey: null,
          director: '',
          castText: '',
          language: '',
          subtitle: '',
          trailerUrl: '',
          endDate: '',
          ticketSurcharge: 0,
        },
  });

  const onSubmit = async (values: MovieFormValues) => {
    setFormError(null);
    const { slug, posterKey, backdropKey, castText, ...rest } = values;
    const fields = {
      ...rest,
      director: orNull(rest.director),
      language: orNull(rest.language),
      subtitle: orNull(rest.subtitle),
      trailerUrl: orNull(rest.trailerUrl),
      endDate: orNull(rest.endDate),
      cast: castOf(castText),
    };
    try {
      if (movie) {
        const body: UpdateMovieRequest = { ...fields };
        // Only send what changed: an unchanged image needs no storage round-trip.
        if (slug !== undefined && slug !== movie.slug) body.slug = slug;
        if ((posterKey ?? null) !== movie.posterKey) body.posterKey = posterKey ?? null;
        if ((backdropKey ?? null) !== movie.backdropKey) body.backdropKey = backdropKey ?? null;
        try {
          await updateMovie(movie.id, body);
        } catch (error) {
          if (errorCodeOf(error) !== CatalogErrorCode.MOVIE_HAS_OPEN_SHOWTIMES) throw error;
          // UC-A03: ending a movie that still has showtimes on sale needs a second "yes".
          const open = openShowtimesSchema.safeParse(apiErrorOf(error)?.details);
          const count = open.success ? String(open.data.openShowtimeCount) : 'một số';
          const ok = window.confirm(
            `Phim còn ${count} suất chiếu đang mở bán sau thời điểm kết thúc này. ` +
              'Các suất đó không bị hủy tự động. Vẫn lưu?',
          );
          if (!ok) return;
          await updateMovie(movie.id, { ...body, force: true });
        }
      } else {
        await createMovie({
          ...fields,
          posterKey: posterKey ?? null,
          backdropKey: backdropKey ?? null,
        });
      }
      await queryClient.invalidateQueries({ queryKey: catalogKeys.all });
      await navigate('/admin/movies');
    } catch (error) {
      const code = errorCodeOf(error);
      const message = catalogErrorMessage(error);
      const codeField = code ? FIELD_OF_CODE[code] : undefined;
      if (codeField) {
        setError(codeField, { message });
        return;
      }
      const fields = errorFieldsOf(error).filter(isFormField);
      for (const field of fields) setError(field, { message: 'Giá trị không hợp lệ.' });
      setFormError(message);
    }
  };

  const title = useWatch({ control, name: 'title' }) ?? '';
  const synopsisLength = (useWatch({ control, name: 'synopsis' }) ?? '').length;

  return (
    <form
      noValidate
      onSubmit={(e) => void handleSubmit(onSubmit)(e)}
      className="grid gap-8 rounded-2xl border border-line/10 bg-surface p-6 lg:grid-cols-[1fr_280px]"
    >
      <div className="space-y-5">
        <FormAlert message={formError} />
        <FormField label="Tên phim" error={errors.title}>
          <Input maxLength={CATALOG_LIMITS.titleMax} {...register('title')} />
        </FormField>
        <FormField
          label="Tên gốc"
          error={errors.originalTitle}
          hint="Không bắt buộc. Tên tiếng Anh hoặc tiếng gốc của phim nhập khẩu; khách có thể tìm theo tên này."
        >
          <Input maxLength={CATALOG_LIMITS.titleMax} {...register('originalTitle')} />
        </FormField>
        {movie && (
          <FormField
            label="Slug (đường dẫn)"
            error={errors.slug}
            hint="Không tự đổi theo tên phim. Đổi slug làm hỏng các liên kết cũ."
          >
            <Input {...register('slug')} />
          </FormField>
        )}
        <div className="grid gap-5 sm:grid-cols-2">
          <FormField label="Thời lượng (phút)" error={errors.duration}>
            <Input
              type="number"
              inputMode="numeric"
              min={CATALOG_LIMITS.durationMin}
              max={CATALOG_LIMITS.durationMax}
              {...register('duration', { valueAsNumber: true })}
            />
          </FormField>
          <FormField label="Ngày khởi chiếu" error={errors.releaseDate}>
            <Input type="date" {...register('releaseDate')} />
          </FormField>
          <FormField
            label="Phụ thu mỗi ghế (₫)"
            hint="Cộng vào giá mọi ghế của suất tạo từ nay, ví dụ phim bom tấn. Suất đã tạo giữ giá cũ."
            error={errors.ticketSurcharge}
          >
            <Input
              type="number"
              inputMode="numeric"
              min={0}
              max={CATALOG_LIMITS.ticketSurchargeMax}
              step={1000}
              {...register('ticketSurcharge', { valueAsNumber: true })}
            />
          </FormField>
          <FormField label="Độ tuổi" error={errors.ageRating}>
            <Select defaultValue="" {...register('ageRating')}>
              <option value="" disabled>
                Chọn phân loại…
              </option>
              {Object.values(AgeRating).map((rating) => (
                <option key={rating} value={rating}>
                  {AGE_RATING_LABELS[rating]}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Trạng thái" error={errors.status}>
            <Select {...register('status')}>
              {Object.values(MovieStatus).map((status) => (
                <option key={status} value={status}>
                  {STATUS_LABELS[status]}
                </option>
              ))}
            </Select>
          </FormField>
        </div>

        <FormField
          label="Nội dung phim"
          error={errors.synopsis}
          hint={`Không bắt buộc. ${synopsisLength}/${CATALOG_LIMITS.synopsisMax} ký tự.`}
        >
          <Textarea rows={5} maxLength={CATALOG_LIMITS.synopsisMax} {...register('synopsis')} />
        </FormField>

        <div className="grid gap-5 sm:grid-cols-2">
          <FormField label="Đạo diễn" error={errors.director} hint="Không bắt buộc.">
            <Input maxLength={CATALOG_LIMITS.personMax} {...register('director')} />
          </FormField>
          <FormField
            label="Ngày kết thúc"
            error={errors.endDate}
            hint="Không bắt buộc. Từ ngày khởi chiếu trở đi."
          >
            <Input type="date" {...register('endDate')} />
          </FormField>
          <FormField label="Ngôn ngữ" error={errors.language} hint="Ví dụ: Tiếng Việt.">
            <Input maxLength={CATALOG_LIMITS.languageMax} {...register('language')} />
          </FormField>
          <FormField
            label="Phụ đề / lồng tiếng"
            error={errors.subtitle}
            hint="Ví dụ: Phụ đề tiếng Việt."
          >
            <Input maxLength={CATALOG_LIMITS.languageMax} {...register('subtitle')} />
          </FormField>
        </div>
        <FormField
          label="Diễn viên"
          error={errors.castText}
          hint={`Mỗi dòng một tên, tối đa ${CATALOG_LIMITS.castMax} người.`}
        >
          <Textarea rows={3} {...register('castText')} />
        </FormField>
        <FormField
          label="Link trailer"
          error={errors.trailerUrl}
          hint="https trên YouTube hoặc Vimeo. Không bắt buộc."
        >
          <Input
            type="url"
            inputMode="url"
            maxLength={CATALOG_LIMITS.trailerUrlMax}
            {...register('trailerUrl')}
          />
        </FormField>

        <Controller
          control={control}
          name="genreIds"
          render={({ field, fieldState }) => (
            <fieldset className="space-y-2" aria-describedby="genre-help">
              <legend className="text-sm font-medium text-cream">Thể loại</legend>
              <p id="genre-help" className="text-xs text-muted-foreground">
                Chọn tối đa {CATALOG_LIMITS.genresPerMovieMax} thể loại.
              </p>
              {genres.isPending && <p className="text-sm text-muted-foreground">Đang tải…</p>}
              {genres.error && (
                <p className="text-sm text-destructive">Không tải được danh sách thể loại.</p>
              )}
              <div className="flex flex-wrap gap-2">
                {genres.data?.map((genre) => {
                  const checked = field.value.includes(genre.id);
                  return (
                    <label
                      key={genre.id}
                      className="flex cursor-pointer items-center gap-2 rounded-full border border-line/15 px-3 py-1.5 text-sm text-cream has-checked:border-brand has-checked:bg-brand/10 has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
                    >
                      <input
                        type="checkbox"
                        className="size-4 accent-[var(--brand)]"
                        checked={checked}
                        onChange={() =>
                          field.onChange(
                            checked
                              ? field.value.filter((id) => id !== genre.id)
                              : [...field.value, genre.id],
                          )
                        }
                      />
                      {genre.name}
                    </label>
                  );
                })}
              </div>
              {fieldState.error && (
                <p role="alert" className="text-sm text-destructive">
                  {fieldState.error.message}
                </p>
              )}
            </fieldset>
          )}
        />

        <div className="flex flex-wrap gap-3 pt-2">
          <Button
            type="submit"
            disabled={isSubmitting || anyUploading}
            className="h-11 rounded-xl px-6 font-semibold"
          >
            {isSubmitting && <Loader2 className="animate-spin" aria-hidden />}
            {movie ? 'Lưu thay đổi' : 'Tạo phim'}
          </Button>
          <Button asChild variant="ghost" className="h-11 rounded-xl">
            <Link to="/admin/movies">Hủy</Link>
          </Button>
        </div>
      </div>

      <div className="space-y-8">
        <Controller
          control={control}
          name="posterKey"
          render={({ field, fieldState }) => (
            <ImageUploader
              kind="poster"
              title={title}
              value={field.value}
              savedKey={movie?.posterKey ?? null}
              savedUrl={movie?.posterUrl ?? null}
              onChange={field.onChange}
              onUploadingChange={uploadingFor('poster')}
              error={fieldState.error?.message}
            />
          )}
        />
        <Controller
          control={control}
          name="backdropKey"
          render={({ field, fieldState }) => (
            <ImageUploader
              kind="backdrop"
              title={title}
              value={field.value}
              savedKey={movie?.backdropKey ?? null}
              savedUrl={movie?.backdropUrl ?? null}
              onChange={field.onChange}
              onUploadingChange={uploadingFor('backdrop')}
              error={fieldState.error?.message}
            />
          )}
        />
      </div>
    </form>
  );
}

export function NewMoviePage() {
  return (
    <AdminShell title="Thêm phim">
      <MovieForm />
    </AdminShell>
  );
}

export function EditMoviePage() {
  const { id = '' } = useParams();
  const { data: movie, isPending, error, refetch } = useAdminMovie(id);

  return (
    <AdminShell title={movie ? `Sửa phim: ${movie.title}` : 'Sửa phim'}>
      {isPending ? (
        <div
          role="status"
          aria-label="Đang tải"
          className="h-96 animate-pulse rounded-2xl bg-line/5"
        />
      ) : errorCodeOf(error) === CatalogErrorCode.MOVIE_NOT_FOUND ? (
        <EmptyState title="Không tìm thấy phim">
          <Link to="/admin/movies" className="font-semibold text-brand hover:underline">
            Về danh sách phim
          </Link>
        </EmptyState>
      ) : error || !movie ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        // Re-mount when the saved movie changes so the form starts from fresh values.
        <MovieForm key={movie.updatedAt} movie={movie} />
      )}
    </AdminShell>
  );
}
