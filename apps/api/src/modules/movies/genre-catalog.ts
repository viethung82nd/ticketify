/**
 * The cinema's own genres (slug + Vietnamese name). The development seed creates them and the
 * TMDB import maps TMDB genres onto them, so both agree on one slug per genre.
 */
export const GENRES = [
  { slug: 'hanh-dong', name: 'Hành động' },
  { slug: 'tinh-cam', name: 'Tình cảm' },
  { slug: 'tam-ly', name: 'Tâm lý' },
  { slug: 'khoa-hoc-vien-tuong', name: 'Khoa học viễn tưởng' },
  { slug: 'hoat-hinh', name: 'Hoạt hình' },
  { slug: 'gia-dinh', name: 'Gia đình' },
  { slug: 'kinh-di', name: 'Kinh dị' },
  { slug: 'hai', name: 'Hài' },
  { slug: 'phieu-luu', name: 'Phiêu lưu' },
] as const;

export type GenreSlug = (typeof GENRES)[number]['slug'];
