import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { useInView } from '../lib/useInView';
import { Button } from '@/shared/components/ui/button';
import { Card, CardContent } from '@/shared/components/ui/card';
import { trackMarketingEvent } from '@/platform/analytics/marketing';

export function CTASection() {
  const { ref, inView } = useInView();
  return (
    <section
      ref={ref}
      data-revealed={inView}
      data-nav-theme="light"
      className="border-t border-[var(--marketing-line)] bg-[var(--marketing-paper)] px-5 py-16 text-[var(--cx-text)] sm:px-8 lg:px-10"
    >
      <div className="mx-auto max-w-7xl">
        <Card className="overflow-hidden rounded-[var(--cx-radius-lg)] border-[var(--marketing-line)] bg-[var(--cx-surface)] text-[var(--cx-text)] shadow-none">
          <CardContent className="flex flex-col gap-8 p-5 sm:p-10 lg:flex-row lg:items-center lg:justify-between">
            <div className="max-w-3xl">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--marketing-accent)]">
                Start with the classification questionnaire
              </p>
              <h2 className="mt-4 text-3xl font-semibold tracking-tight text-[var(--cx-text)] sm:text-5xl">
                Turn AI-system answers into{' '}
                <span className="text-[var(--marketing-accent)]">
                  reviewable documentation.
                </span>
              </h2>
              <p className="mt-4 text-base leading-8 text-[var(--cx-text-secondary)]">
                Start with classification. Continue in a workspace or with our team.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Button
                asChild
                size="lg"
                className="bg-[var(--cx-brand)] text-white hover:bg-[var(--cx-brand-hover)]"
              >
                <Link
                  to="/eu-ai-act-checker?source=cta_section"
                  onClick={() =>
                    trackMarketingEvent('marketing_submit_cta_clicked', {
                      source: 'cta_section',
                    })
                  }
                >
                  Start the classification questionnaire
                  <ArrowRight className="ml-2 h-4 w-4 shrink-0" />
                </Link>
              </Button>
              <a
                href="https://calendly.com/neuraldocx"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center px-2 py-3 text-sm font-semibold text-[var(--marketing-accent)] underline decoration-[var(--marketing-line)] underline-offset-4 transition hover:decoration-current"
              >
                Discuss a consultancy workflow
              </a>
            </div>
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
