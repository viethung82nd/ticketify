import { ComingSoon, HowItWorks, NowShowing } from '@/components/home/home-sections';
import { LatestSlider } from '@/components/home/latest-slider';
import { QuickLinks } from '@/components/home/quick-links';

export function HomePage() {
  return (
    <>
      <QuickLinks />
      <LatestSlider />
      <NowShowing />
      <ComingSoon />
      <HowItWorks />
    </>
  );
}
