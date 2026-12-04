import { needsModeration } from './banned-words';

describe('needsModeration', () => {
  it.each(['Phim chán VCL', 'đm phim gì vậy', 'Đéo hay', 'nhạt như cứt', 'what the FUCK'])(
    'holds %p',
    (text) => {
      expect(needsModeration(text)).toBe(true);
    },
  );

  it.each([
    null,
    '',
    'Màn hình lớn, âm thanh tốt',
    'cutting-edge effects',
    'ccc không sao',
    'Đi xem cùng con, cút kít vui',
    'Lon nước ngọt hơi đắt',
  ])('lets %p through', (text) => {
    expect(needsModeration(text)).toBe(false);
  });
});
