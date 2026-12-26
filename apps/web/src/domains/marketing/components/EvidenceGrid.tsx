import { useId, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Bot,
  Check,
  CircleAlert,
  Clock3,
  FileCheck2,
  FileText,
  ChevronLeft,
  ChevronRight,
  ScanEye,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import {
  DEMO_REVIEW_PROCEDURE,
  DEMO_SCENARIO,
} from '@/domains/assessments/loan-approval-demo';
import { useInView } from '../lib/useInView';
import '@/styles/evidence-grid.css';

const records = [
  {
    name: 'System profile',
    icon: Bot,
    page: 1,
    pdfTop: 146,
    status: 'Complete',
    tone: 'complete',
    heading: DEMO_SCENARIO.systemName,
    description: DEMO_SCENARIO.useCase,
  },
  {
    name: 'Risk assessment',
    icon: ShieldCheck,
    page: 1,
    pdfTop: 304,
    status: 'Needs review',
    tone: 'pending',
    heading: 'Potentially high risk',
    description:
      'A reviewer should check whether the system’s role in credit scoring supports this preliminary classification.',
  },
  {
    name: 'Human oversight',
    icon: ScanEye,
    page: 1,
    pdfTop: 462,
    status: 'Evidence linked',
    tone: 'complete',
    heading: DEMO_REVIEW_PROCEDURE.fileName,
    href: DEMO_REVIEW_PROCEDURE.href,
    description: 'Reviewer note — ' + DEMO_REVIEW_PROCEDURE.reviewerNote,
  },
  {
    name: 'Risk controls',
    icon: SlidersHorizontal,
    page: 2,
    pdfTop: 146,
    status: 'Evidence missing',
    tone: 'missing',
    heading: 'Add a validation report',
    description:
      'Attach test results showing how often the system incorrectly declined eligible applicants, broken down by test group.',
  },
  {
    name: 'Technical documentation',
    icon: FileText,
    page: 2,
    pdfTop: 304,
    status: 'Draft ready',
    tone: 'pending',
    heading: 'Check the system description',
    description:
      'Compare the draft’s inputs, scoring method and outputs with the version in use. Record any differences before review.',
  },
  {
    name: 'Approval',
    icon: FileCheck2,
    page: 2,
    pdfTop: 462,
    status: 'Awaiting reviewer',
    tone: 'pending',
    heading: 'Prepare for sign-off',
    description:
      'Link the risk control evidence and resolve the reviewer’s note before requesting approval.',
  },
] as const;

const statusIcons = { complete: Check, pending: Clock3, missing: CircleAlert };
const reviewPdf = '/examples/loan-approval-review.pdf';
// Positions in the 480 × 680 point sample PDF.
const pageHeight = 680;
const sectionHeight = 158;
const pages = [
  { number: 1, title: 'System profile, risk assessment and human oversight' },
  { number: 2, title: 'Risk controls, technical documentation and approval' },
];

function positionSection(viewer: HTMLDivElement, behavior: ScrollBehavior) {
  const section = viewer.querySelector<HTMLElement>('[aria-pressed="true"]');
  if (!section) return;
  const target = section.getBoundingClientRect();
  const viewport = viewer.getBoundingClientRect();
  const top =
    viewer.scrollTop +
    target.top -
    viewport.top -
    (viewer.clientHeight - target.height) / 2;
  if (behavior === 'smooth' && typeof viewer.scrollTo === 'function') {
    viewer.scrollTo({ top, behavior });
  } else {
    viewer.scrollTop = top;
  }
}

export function EvidenceGrid() {
  const { ref, inView } = useInView();
  const panelId = useId();
  const viewer = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState({ index: 2, jump: false });
  const { index } = selection;
  const selected = records[index];

  function selectRecord(index: number) {
    setSelection({ index, jump: true });
  }

  useLayoutEffect(() => {
    const element = viewer.current;
    if (!element) return;
    const reduced = window.matchMedia?.(
      '(prefers-reduced-motion: reduce)',
    ).matches;
    const behavior = selection.jump && !reduced ? 'smooth' : 'instant';
    positionSection(element, behavior);
    if (selection.jump) {
      element.scrollIntoView?.({ behavior, block: 'nearest' });
    }
  }, [selection]);

  useLayoutEffect(() => {
    const element = viewer.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() =>
      positionSection(element, 'instant'),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <section
      ref={ref}
      aria-label="Loan approval evidence"
      className="ndx-evidence"
    >
      <div className="ndx-evidence-list">
        <div
          className="ndx-evidence-grid"
          role="group"
          aria-label="Example records"
          data-visible={inView}
        >
          {records.map((record, tileIndex) => {
            const Icon = record.icon;
            const StatusIcon = statusIcons[record.tone];
            return (
              <button
                type="button"
                key={record.name}
                aria-pressed={record === selected}
                aria-controls={panelId}
                style={{ animationDelay: tileIndex * 65 + 'ms' }}
                data-tone={record.tone}
                onClick={() => selectRecord(tileIndex)}
              >
                <Icon className="ndx-evidence-icon" size={24} aria-hidden />
                <strong>{record.name}</strong>
                <span>
                  <StatusIcon size={15} aria-hidden />
                  {record.status}
                </span>
              </button>
            );
          })}
          <span
            className="ndx-evidence-selection"
            data-index={index}
            aria-hidden
          />
        </div>
        <div
          className="ndx-evidence-detail"
          aria-live="polite"
          aria-atomic="true"
        >
          <div className="ndx-evidence-note" key={selected.name}>
            <h3>
              {'href' in selected ? (
                <a
                  href={selected.href}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <FileText size={17} aria-hidden />
                  {selected.heading}
                  <ArrowUpRight size={15} aria-hidden />
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              ) : (
                selected.heading
              )}
            </h3>
            <p>{selected.description}</p>
          </div>
        </div>
      </div>
      <figure className="ndx-review-preview">
        <figcaption>
          <span>
            <FileText size={17} aria-hidden />
            <span className="ndx-review-filename">
              Loan approval review.pdf
            </span>
            <span className="ndx-review-compact-name">Review.pdf</span>
          </span>
          <div className="ndx-review-navigation">
            <button
              type="button"
              aria-label="Previous section"
              disabled={index === 0}
              onClick={() => selectRecord(index - 1)}
            >
              <ChevronLeft size={18} aria-hidden />
            </button>
            <span>
              <span className="sr-only">Section </span>
              {index + 1} / {records.length}
            </span>
            <button
              type="button"
              aria-label="Next section"
              disabled={index === records.length - 1}
              onClick={() => selectRecord(index + 1)}
            >
              <ChevronRight size={18} aria-hidden />
            </button>
          </div>
          <a
            href={reviewPdf + '#page=' + selected.page}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open PDF <ArrowUpRight size={15} aria-hidden />
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </figcaption>
        <div
          ref={viewer}
          id={panelId}
          className="ndx-review-pages"
          role="region"
          aria-label="Loan approval PDF preview"
          tabIndex={0}
        >
          {pages.map(({ number, title }) => (
            <div className="ndx-review-page" key={number}>
              <img
                src={'/examples/loan-approval-review-' + number + '.webp'}
                width={1200}
                height={1700}
                alt={'Page ' + number + '. ' + title}
              />
              {records.map(
                (record, tileIndex) =>
                  record.page === number && (
                    <button
                      type="button"
                      key={record.name}
                      className="ndx-review-highlight"
                      aria-label={'Show ' + record.name + ' in the review'}
                      aria-pressed={record === selected}
                      onClick={() => selectRecord(tileIndex)}
                      data-section={record.name}
                      data-current={record === selected}
                      style={{
                        top: (record.pdfTop / pageHeight) * 100 + '%',
                        height: (sectionHeight / pageHeight) * 100 + '%',
                      }}
                    />
                  ),
              )}
            </div>
          ))}
        </div>
      </figure>
    </section>
  );
}
