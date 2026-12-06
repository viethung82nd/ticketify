import { ComingSoon, NowShowing } from '@/components/home/home-sections';
import { LatestSlider } from '@/components/home/latest-slider';
import { MarqueeBand } from '@/components/home/marquee-band';
import { TrendingSection } from '@/components/home/trending-section';
import { usePageTitle } from '@/lib/page-title';

export function HomePage() {
  usePageTitle();
  return (
    <>
      <LatestSlider />
      <MarqueeBand />
      <TrendingSection />
      <NowShowing />
      <ComingSoon />
    </>
  );
}
