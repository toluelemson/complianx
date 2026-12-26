import { Link } from 'react-router-dom';
import { ReadinessRecord } from './ReadinessRecord';
import { Button } from '@/shared/components/ui/button';
import { trackMarketingEvent } from '@/platform/analytics/marketing';

export function Hero() {
  return (
    <section
      id="product"
      className="hz-marketing-hero relative z-10 w-full"
    >
      <div className="hz-marketing-container grid min-w-0 gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(360px,440px)] lg:items-center lg:gap-16">
        <div className="min-w-0 max-w-3xl animate-enter-up">
          <h1 className="animate-enter-up animation-delay-100 max-w-[680px] text-4xl font-medium tracking-[-0.04em] text-[#383838] sm:text-6xl lg:text-[4rem] lg:leading-[1.02]">
            EU AI Act documentation,{' '}
            <span className="inline-block text-[var(--marketing-accent)]">
              ready for review.
            </span>
          </h1>
          <p className="animate-enter-up animation-delay-200 mt-5 max-w-xl text-base leading-7 text-[#5e5e5e] sm:text-lg sm:leading-8">
            Classify your AI use case. Build reviewable documentation.
          </p>

          <div className="hz-marketing-actions animate-enter-up animation-delay-300 mt-7 flex flex-col justify-start gap-3 sm:flex-row sm:flex-wrap">
            <Button
              asChild
              size="lg"
              className="w-full bg-[#d40c2e] px-7 text-white hover:bg-[#e21236] sm:w-auto"
            >
              <Link
                to="/eu-ai-act-checker?source=hero"
                onClick={() =>
                  trackMarketingEvent('marketing_submit_cta_clicked', {
                    source: 'hero',
                  })
                }
              >
                Start the classification questionnaire
              </Link>
            </Button>
            <Link
              to="/demo/loan-approval-ai"
              className="inline-flex items-center justify-center px-2 py-3 text-sm font-semibold text-[var(--marketing-accent)] underline decoration-[var(--marketing-line)] underline-offset-4 transition hover:decoration-current sm:justify-start"
            >
              Try the loan approval demo
            </Link>
          </div>
        </div>
        <ReadinessRecord />
      </div>
    </section>
  );
}
