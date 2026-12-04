import { ComingSoon, HowItWorks, NowShowing } from '@/components/home/home-sections';
import { LatestSlider } from '@/components/home/latest-slider';
import { QuickLinks } from '@/components/home/quick-links';
import { TrendingSection } from '@/components/home/trending-section';

export function HomePage() {
  return (
    <>
      {/* The newest releases are the first screen; the shortcuts sit right under them. */}
      <LatestSlider />
      <QuickLinks />
      <TrendingSection />
      <NowShowing />
      <ComingSoon />
      <HowItWorks />
    </>
  );
}
