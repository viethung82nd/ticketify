import { ComingSoon, HowItWorks, NowShowing } from '@/components/home/home-sections';
import { LatestSlider } from '@/components/home/latest-slider';
import { QuickLinks } from '@/components/home/quick-links';
import { TrendingSection } from '@/components/home/trending-section';

export function HomePage() {
  return (
    <>
      <QuickLinks />
      <TrendingSection />
      <LatestSlider />
      <NowShowing />
      <ComingSoon />
      <HowItWorks />
    </>
  );
}
