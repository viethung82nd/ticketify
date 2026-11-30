import { Hero } from '@/components/home/hero';
import { HowItWorks, NowShowing } from '@/components/home/home-sections';
import { QuickLinks } from '@/components/home/quick-links';

export function HomePage() {
  return (
    <>
      <QuickLinks />
      <Hero />
      <NowShowing />
      <HowItWorks />
    </>
  );
}
