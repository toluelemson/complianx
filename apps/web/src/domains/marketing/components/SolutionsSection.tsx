import { EvidenceGrid } from './EvidenceGrid';
import { useInView } from '../lib/useInView';

export function SolutionsSection() {
  const { ref, inView } = useInView();

  return (
    <section
      ref={ref}
      data-revealed={inView}
      id="solutions"
      className="w-full bg-[var(--marketing-band)] py-10 md:py-14"
    >
      <div className="hz-marketing-container">
        <div className="mb-6">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--marketing-accent)]">
            Loan approval example
          </p>
          <h2 className="mt-2 text-3xl font-semibold tracking-tight text-[var(--cx-text)]">
            What’s ready for review?
          </h2>
        </div>
        <EvidenceGrid />
      </div>
    </section>
  );
}
