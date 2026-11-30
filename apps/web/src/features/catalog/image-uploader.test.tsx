import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { presignBackdrop, presignPoster, putToStorage } from './catalog-api';
import { ImageUploader } from './image-uploader';

vi.mock('./catalog-api', () => ({
  presignPoster: vi.fn(),
  presignBackdrop: vi.fn(),
  putToStorage: vi.fn(),
}));

const MB = 1024 * 1024;

/** A JPEG `File` reporting `size` bytes without allocating them. */
function jpeg(size: number): File {
  const file = new File(['x'], 'image.jpg', { type: 'image/jpeg' });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

function setup(kind: 'poster' | 'backdrop') {
  const onChange = vi.fn();
  render(
    <ImageUploader
      kind={kind}
      title="Mùa Hạ"
      value={null}
      savedKey={null}
      savedUrl={null}
      onChange={onChange}
      onUploadingChange={() => undefined}
    />,
  );
  const input = screen.getByLabelText(kind === 'poster' ? 'Poster' : 'Ảnh nền');
  const pick = (file: File) => fireEvent.change(input, { target: { files: [file] } });
  return { onChange, pick };
}

describe('ImageUploader', () => {
  beforeEach(() => {
    // jsdom has no object URLs.
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    vi.mocked(putToStorage).mockResolvedValue();
  });
  afterEach(() => vi.clearAllMocks());

  it('allows a 3 MB backdrop and uploads it through the backdrop endpoint', async () => {
    vi.mocked(presignBackdrop).mockResolvedValue({
      key: 'backdrops/k.jpg',
      uploadUrl: 'https://storage.test/k',
      expiresIn: 300,
    });
    const { onChange, pick } = setup('backdrop');

    pick(jpeg(3 * MB));

    await waitFor(() => expect(onChange).toHaveBeenCalledWith('backdrops/k.jpg'));
    expect(presignBackdrop).toHaveBeenCalledWith({ contentType: 'image/jpeg', sizeBytes: 3 * MB });
    expect(presignPoster).not.toHaveBeenCalled();
  });

  it('refuses a poster over 2 MB and a backdrop over 5 MB before any request', () => {
    setup('poster').pick(jpeg(3 * MB));
    expect(screen.getByRole('alert')).toHaveTextContent('Poster tối đa 2 MB.');

    setup('backdrop').pick(jpeg(5 * MB + 1));
    expect(screen.getAllByRole('alert')[1]).toHaveTextContent('Ảnh nền tối đa 5 MB.');

    expect(presignPoster).not.toHaveBeenCalled();
    expect(presignBackdrop).not.toHaveBeenCalled();
  });
});
