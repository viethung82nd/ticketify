import { ComingSoon, NowShowing } from '@/components/home/home-sections';
import { LatestSlider } from '@/components/home/latest-slider';
import { usePageTitle } from '@/lib/page-title';

export function HomePage() {
  usePageTitle();
  return (
    <>
      <LatestSlider />
      <NowShowing />
      <ComingSoon />
    </>
  );
}
