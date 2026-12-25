import { Navbar } from '../components/Navbar';
import { PricingSection } from '../components/PricingSection';
import '@/styles/homepage-pricing.css';

export default function PricingPage() {
  return (
    <div className="ndx-marketing min-h-screen bg-[var(--cx-canvas)] text-[var(--cx-text)]">
      <a href="#main" className="ndx-skip">Skip to content</a>
      <Navbar fromLanding={false} />
      <main id="main"><PricingSection standalone /></main>
    </div>
  );
}
