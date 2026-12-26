import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useInView } from '../lib/useInView';

const FAQ_ITEMS = [
  {
    question: 'What is Neuraldocx?',
    answer:
      'Neuraldocx is a documentation and approval workspace for AI systems.',
  },
  {
    question: 'What exactly do you deliver?',
    answer:
      'An EU AI Act Documentation Package with system facts, evidence, review history, and approval status.',
  },
  {
    question: 'Who is this service for?',
    answer: 'For SMEs, AI teams, and consultants managing client work.',
  },
  {
    question: "Why shouldn't we do this ourselves?",
    answer:
      'You can. Neuraldocx keeps intake, evidence, review, approval, and versions together.',
  },
  {
    question: 'How fast can we get our documentation?',
    answer:
      'It depends on your information and evidence. The workspace shows what is missing.',
  },
  {
    question: 'What do you need from us to start?',
    answer:
      'Start with a description of your AI system, its data and intended use. The workspace helps you identify and organise the remaining evidence.',
  },
  {
    question: 'Is this compliant with the EU AI Act?',
    answer:
      'Neuraldocx supports documentation work. It does not replace legal or compliance review.',
  },
  {
    question: 'Will this help with investors or partnerships?',
    answer:
      'Yes. Clean, structured compliance documentation builds trust, speeds up due diligence, and shows the maturity of your AI system.',
  },
  {
    question: 'Do you offer revisions?',
    answer:
      'Yes. We include revision rounds to refine the documentation based on your feedback.',
  },
  {
    question: 'Can you handle urgent requests?',
    answer:
      'Contact our team about urgent requirements. Delivery timing depends on the system, available evidence, and agreed scope.',
  },
  {
    question: 'How much does it cost?',
    answer:
      'The classification questionnaire is free. Pro is €149 per workspace per month. Done-for-you support starts at €2,500.',
  },
  {
    question: 'Is this a one-time service or ongoing?',
    answer:
      'Both. We offer one-time documentation delivery and ongoing compliance monitoring as an optional upgrade.',
  },
  {
    question: 'What makes NeuralDocx different?',
    answer:
      'Structured intake, evidence mapping, human review, and version history in one place.',
  },
  {
    question: 'What happens after delivery?',
    answer:
      'You can export available documents in PDF or DOCX format, and supporting records once approval checks pass.',
  },
  {
    question: 'How do we get started?',
    answer:
      'Start with the questionnaire. Request an invitation or submit your system for assisted support.',
  },
];

export function FaqSection() {
  const [openIndex, setOpenIndex] = useState<number | null>(0);
  const [showAll, setShowAll] = useState(false);
  const visibleItems = showAll ? FAQ_ITEMS : FAQ_ITEMS.slice(0, 3);
  const { ref, inView } = useInView();

  return (
    <section
      ref={ref}
      data-revealed={inView}
      data-nav-theme="light"
      aria-labelledby="marketing-faq-heading"
      className="relative overflow-hidden bg-[var(--cx-surface)] px-5 py-20 sm:px-8 lg:px-10"
    >
      <div className="mx-auto max-w-3xl">
        <div className="text-center">
          <h2 id="marketing-faq-heading" className="text-4xl font-semibold tracking-tight text-[var(--cx-text)] sm:text-5xl">
            Questions?
          </h2>
        </div>

        <div className="mt-10 space-y-3">
          {visibleItems.map((item, index) => {
            const isOpen = openIndex === index;

            return (
              <div
                key={item.question}
                className={`rounded-[1.6rem] border border-[var(--marketing-line)] transition-colors duration-300 hover:border-[var(--marketing-accent)] ${isOpen ? 'bg-[var(--marketing-paper)]' : 'bg-[var(--cx-surface)]'}`}
              >
                <button
                  type="button"
                  onClick={() => setOpenIndex(isOpen ? null : index)}
                  className="flex w-full items-center justify-between gap-6 px-6 py-5 text-left sm:px-7 sm:py-6"
                  aria-expanded={isOpen}
                  aria-controls={`marketing-faq-answer-${index}`}
                >
                  <span className="text-lg font-semibold tracking-[-0.02em] text-[var(--cx-text)] sm:text-[1.35rem]">
                    {item.question}
                  </span>
                  <ChevronDown
                    className={`h-5 w-5 shrink-0 text-[var(--marketing-accent)] transition-transform duration-300 ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                <div
                  id={`marketing-faq-answer-${index}`}
                  aria-hidden={!isOpen}
                  className="grid overflow-hidden transition-[grid-template-rows,opacity] duration-300 ease-out"
                  style={{
                    gridTemplateRows: isOpen ? '1fr' : '0fr',
                    opacity: isOpen ? 1 : 0.72,
                  }}
                >
                  <div className="min-h-0">
                    <div className="px-6 pb-6 pt-0 sm:px-7 sm:pb-7">
                      <div className="border-t border-[var(--marketing-line)] pt-5">
                        <p className="max-w-2xl text-[15px] leading-7 text-[var(--cx-text-secondary)]">
                          {item.answer}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-8 flex justify-center">
          <button
            type="button"
            onClick={() => { if (showAll && openIndex !== null && openIndex > 2) setOpenIndex(0); setShowAll(value => !value); }}
            aria-expanded={showAll}
            className="inline-flex items-center justify-center rounded-[var(--cx-radius)] bg-[var(--marketing-tint)] px-6 py-3 text-sm font-semibold text-[var(--marketing-accent)] transition duration-300 hover:bg-[var(--marketing-band)]"
          >
            {showAll ? 'Show fewer' : 'More questions'}
          </button>
        </div>
      </div>
    </section>
  );
}
