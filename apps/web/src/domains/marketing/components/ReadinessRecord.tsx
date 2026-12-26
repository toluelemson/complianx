import {
  Check,
  FileText,
  MessageSquareText,
  Pause,
  Play,
  ShieldCheck,
} from 'lucide-react';
import { useDemoPlayback } from '../lib/useDemoPlayback';
import { DEMO_REVIEW_PROCEDURE } from '@/domains/assessments/loan-approval-demo';
import '@/styles/readiness-record.css';

const stages = [
  {
    name: 'Assess',
    label: 'Does the system assess creditworthiness?',
    detail: 'Yes, for consumer loans',
    result: 'Potentially high risk',
    caption: 'Preliminary classification',
    icon: ShieldCheck,
  },
  {
    name: 'Comply',
    label: 'Human oversight',
    detail: DEMO_REVIEW_PROCEDURE.fileName,
    result: 'Evidence linked',
    caption: 'Supporting document',
    icon: FileText,
  },
  {
    name: 'Review',
    label: 'Reviewer note',
    detail: DEMO_REVIEW_PROCEDURE.reviewerNote,
    result: 'Ready for review',
    caption: 'Review status',
    icon: MessageSquareText,
  },
];

export function ReadinessRecord() {
  const {
    ref,
    selection,
    select: selectStage,
    playing,
    setPlaying,
    reduced,
  } = useDemoPlayback(stages.length, 2600, stages.length - 1);
  const { index } = selection;

  const stage = stages[index];
  const Icon = stage.icon;
  const control = playing ? 'Pause' : 'Play';
  const ControlIcon = playing ? Pause : Play;

  return (
    <section
      ref={ref}
      className="ndx-record"
      aria-label="Loan approval example"
    >
      <div className="ndx-record-sheet">
        <div className="ndx-record-heading">
          <div>
            <small>Readiness record</small>
            <h2>Loan approval AI</h2>
          </div>
          {!reduced && (
            <button
              type="button"
              className="ndx-record-play"
              onClick={() => setPlaying(!playing)}
              aria-label={control + ' example'}
            >
              <ControlIcon size={15} aria-hidden />
              {control}
            </button>
          )}
        </div>
        <div
          className="ndx-record-steps"
          role="group"
          aria-label="Example stages"
        >
          <div className="ndx-record-track" aria-hidden>
            <span
              className="ndx-record-fill"
              style={{ width: index * 50 + '%' }}
            />
            <span
              className="ndx-record-marker"
              style={{ left: index * 50 + '%' }}
            >
              <span key={index}>
                <FileText size={17} />
              </span>
            </span>
          </div>
          {stages.map(({ name }, i) => (
            <button
              type="button"
              key={name}
              aria-pressed={i === index}
              onClick={() => selectStage(i)}
            >
              <span className="ndx-record-dot" aria-hidden>
                {i < index && <Check size={14} strokeWidth={2.5} />}
              </span>
              {name}
            </button>
          ))}
        </div>
        <div
          className="ndx-record-panel"
          aria-live={playing ? 'off' : 'polite'}
        >
          <div className="ndx-record-content" key={stage.name}>
            <div className="ndx-record-row">
              <span className="ndx-record-icon">
                <Icon size={20} aria-hidden />
              </span>
              <div>
                <small>{stage.label}</small>
                <strong>{stage.detail}</strong>
              </div>
            </div>
            <div className="ndx-record-result" data-preliminary={index === 0}>
              <small>{stage.caption}</small>
              <strong>{stage.result}</strong>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
