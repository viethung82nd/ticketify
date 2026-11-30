import {
  isPosterContentType,
  MOVIE_IMAGES,
  type MovieImageKind,
  posterContentTypes,
  type PosterUpload,
  type PosterUploadRequest,
} from '@ticketify/shared';
import { ImageUp, Loader2, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { MoviePoster } from '@/components/catalog/movie-poster';
import { Button } from '@/components/ui/button';
import { presignBackdrop, presignPoster, putToStorage } from './catalog-api';
import { catalogErrorMessage } from './catalog-errors';

type UploadState =
  { kind: 'idle' } | { kind: 'uploading'; percent: number } | { kind: 'error'; message: string };

/** Wording and upload endpoint of each image kind. */
const KINDS: Record<
  MovieImageKind,
  {
    label: string;
    /** Lower-case noun for sentences ("Bỏ poster", "Tiến trình tải ảnh nền"). */
    noun: string;
    help: string;
    presign: (body: PosterUploadRequest) => Promise<PosterUpload>;
  }
> = {
  poster: {
    label: 'Poster',
    noun: 'poster',
    help: 'JPEG, PNG hoặc WebP, tối đa 2 MB. Tỷ lệ 2:3 hiển thị đẹp nhất.',
    presign: presignPoster,
  },
  backdrop: {
    label: 'Ảnh nền',
    noun: 'ảnh nền',
    help: 'JPEG, PNG hoặc WebP, tối đa 5 MB. Ảnh ngang 16:9 (ví dụ 1920×1080), dùng cho slider trang chủ và trang phim.',
    presign: presignBackdrop,
  },
};

const megabytes = (bytes: number) => bytes / (1024 * 1024);

/** Same size rules as the API (`posterUploadRequestSchema` and the backdrop one). */
function sizeProblem(kind: MovieImageKind, file: File): string | null {
  if (file.size === 0) return 'Tệp ảnh rỗng.';
  const { maxBytes } = MOVIE_IMAGES[kind];
  if (file.size > maxBytes) return `${KINDS[kind].label} tối đa ${megabytes(maxBytes)} MB.`;
  return null;
}

/** 16:9 preview of a backdrop, or a placeholder without one. */
function BackdropPreview({ url }: { url: string | null }) {
  return (
    <div className="flex aspect-video w-full items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-gradient-to-br from-secondary to-surface">
      {url ? (
        <img src={url} alt="" className="size-full object-cover" />
      ) : (
        <span className="text-xs text-muted-foreground">Chưa có ảnh nền</span>
      )}
    </div>
  );
}

/**
 * A movie image field: pick a file → check type/size → `POST /admin/uploads/{kind}` → PUT to
 * the presigned URL with progress → hand the storage key to the form.
 */
export function ImageUploader({
  kind,
  title,
  value,
  savedUrl,
  savedKey,
  onChange,
  onUploadingChange,
  error,
}: {
  kind: MovieImageKind;
  /** Movie title, shown on the poster placeholder. */
  title: string;
  /** Current form value. */
  value: string | null | undefined;
  /** URL of the image already saved on the movie (edit form). */
  savedUrl: string | null;
  savedKey: string | null;
  onChange: (key: string | null) => void;
  onUploadingChange: (uploading: boolean) => void;
  error?: string;
}) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<UploadState>({ kind: 'idle' });
  const [preview, setPreview] = useState<string | null>(null);
  const { label, noun, help, presign } = KINDS[kind];

  // Object URLs hold the file in memory until revoked.
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  const upload = async (file: File) => {
    const contentType = file.type;
    if (!isPosterContentType(contentType)) {
      setState({ kind: 'error', message: 'Chỉ nhận ảnh JPEG, PNG hoặc WebP.' });
      return;
    }
    const problem = sizeProblem(kind, file);
    if (problem) {
      setState({ kind: 'error', message: problem });
      return;
    }
    setPreview(URL.createObjectURL(file));
    setState({ kind: 'uploading', percent: 0 });
    onUploadingChange(true);
    try {
      const { key, uploadUrl } = await presign({ contentType, sizeBytes: file.size });
      await putToStorage(uploadUrl, file, (percent) => setState({ kind: 'uploading', percent }));
      onChange(key);
      setState({ kind: 'idle' });
    } catch (uploadError) {
      setPreview(null);
      setState({ kind: 'error', message: catalogErrorMessage(uploadError) });
    } finally {
      onUploadingChange(false);
    }
  };

  const remove = () => {
    setPreview(null);
    setState({ kind: 'idle' });
    onChange(null);
  };

  const shownUrl = preview ?? (value && value === savedKey ? savedUrl : null);
  const message = state.kind === 'error' ? state.message : error;

  return (
    <div className="space-y-2">
      <span className="block text-sm font-medium text-cream" id={`${inputId}-label`}>
        {label}
      </span>
      <div className={kind === 'poster' ? 'flex items-start gap-4' : 'space-y-3'}>
        {kind === 'poster' ? (
          <MoviePoster
            title={title || 'Chưa có tên'}
            posterUrl={shownUrl}
            className="w-32 shrink-0"
          />
        ) : (
          <BackdropPreview url={shownUrl} />
        )}
        <div className="min-w-0 space-y-3">
          <input
            ref={inputRef}
            id={inputId}
            type="file"
            accept={posterContentTypes.join(',')}
            className="sr-only"
            aria-labelledby={`${inputId}-label`}
            aria-describedby={`${inputId}-help`}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void upload(file);
            }}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              className="rounded-xl"
              disabled={state.kind === 'uploading'}
              onClick={() => inputRef.current?.click()}
            >
              <ImageUp aria-hidden />
              {value ? 'Đổi ảnh' : 'Chọn ảnh'}
              <span className="sr-only"> {noun}</span>
            </Button>
            {value && state.kind !== 'uploading' && (
              <Button type="button" variant="ghost" className="rounded-xl" onClick={remove}>
                <X aria-hidden />
                Bỏ {noun}
              </Button>
            )}
          </div>
          {state.kind === 'uploading' && (
            <div className="space-y-1.5" role="status">
              <div className="flex items-center gap-2 text-sm text-cream">
                <Loader2 className="size-4 animate-spin" aria-hidden />
                Đang tải lên… {state.percent}%
              </div>
              <progress
                value={state.percent}
                max={100}
                aria-label={`Tiến trình tải ${noun}`}
                className="h-1.5 w-48 overflow-hidden rounded-full [&::-moz-progress-bar]:bg-brand [&::-webkit-progress-bar]:bg-white/10 [&::-webkit-progress-value]:bg-brand"
              />
            </div>
          )}
          <p id={`${inputId}-help`} className="text-xs text-muted-foreground">
            {help}
          </p>
          {message && (
            <p role="alert" className="text-sm text-destructive">
              {message}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
