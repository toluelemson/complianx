import { Check } from 'lucide-react';
import type { EuAiActQuestion, EuAiActStep } from '../types';
import { HelpTooltip } from '@/shared/components/ui/help-tooltip';
import '@/styles/assessment.css';

export function QuestionSteps({
  steps,
  index,
  firstIncomplete,
  busy,
  onStep,
}: {
  steps: EuAiActStep[];
  index: number;
  firstIncomplete: number;
  busy: boolean;
  onStep: (index: number) => void;
}) {
  if (steps.length < 2) return null;
  return (
    <nav className="ndx-tabs ndx-question-tabs" aria-label="Assessment steps">
      {steps.map((step, position) => (
        <button
          key={step.key}
          aria-current={position === index ? 'step' : undefined}
          disabled={
            busy || (firstIncomplete >= 0 && position > firstIncomplete)
          }
          onClick={() => onStep(position)}
        >
          {position < index &&
            (firstIncomplete < 0 || firstIncomplete > position) && (
              <Check size={15} />
            )}
          {step.title}
        </button>
      ))}
    </nav>
  );
}

export function Question({
  question,
  value,
  onChange,
}: {
  question: EuAiActQuestion;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  return (
    <div>
      <QuestionControl question={question} value={value} onChange={onChange} />
    </div>
  );
}

function QuestionControl({
  question,
  value,
  onChange,
}: {
  question: EuAiActQuestion;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  if (question.type === 'boolean')
    return (
      <fieldset className="ndx-question">
        <legend className="ndx-question-label">
          <QuestionLabel label={question.label} />
          {question.required ? (
            <span aria-hidden="true" className="ndx-required">
              Required
            </span>
          ) : null}
        </legend>
        {question.helperText || question.explanation ? (
          <p className="ndx-muted mt-1">
            {question.helperText ?? question.explanation}
          </p>
        ) : null}
        <div className="ndx-choice-grid">
          {[true, false].map((option) => (
            <button
              key={String(option)}
              type="button"
              aria-pressed={value === option}
              onClick={() => onChange(option)}
              className="ndx-choice"
            >
              {option ? 'Yes' : 'No'}
            </button>
          ))}
        </div>
      </fieldset>
    );
  if (question.options?.length)
    return (
      <fieldset className="ndx-question">
        <legend className="ndx-question-label">
          <QuestionLabel label={question.label} />
          {question.required && <span className="ndx-required">Required</span>}
        </legend>
        {question.helperText && (
          <p className="ndx-muted mt-1">{question.helperText}</p>
        )}
        <div className="ndx-choice-list">
          {question.options.map((option) => (
            <label key={option.key} className="ndx-choice">
              <input
                type={question.type === 'multi' ? 'checkbox' : 'radio'}
                name={question.key}
                checked={
                  question.type === 'multi'
                    ? Array.isArray(value) && value.includes(option.value)
                    : value === option.value
                }
                onChange={(event) =>
                  onChange(
                    question.type === 'multi'
                      ? event.target.checked
                        ? Array.from(
                            new Set([
                              ...(Array.isArray(value) ? value : []),
                              option.value,
                            ]),
                          )
                        : (Array.isArray(value) ? value : []).filter(
                            (item) => item !== option.value,
                          )
                      : option.value,
                  )
                }
              />
              <span>
                <QuestionLabel label={option.label} />
                {option.helperText && <small>{option.helperText}</small>}
              </span>
            </label>
          ))}
        </div>
        {question.explanation ? (
          <p className="ndx-muted mt-1">{question.explanation}</p>
        ) : null}
      </fieldset>
    );
  return (
    <label className="ndx-field ndx-question-label">
      <QuestionLabel label={question.label} />
      {question.required ? ' *' : ''}
      <input
        type={question.type === 'number' ? 'number' : 'text'}
        value={String(value ?? '')}
        onChange={(event) =>
          onChange(
            question.type === 'number'
              ? event.target.value === ''
                ? ''
                : Number(event.target.value)
              : event.target.value,
          )
        }
        className="ndx-control"
      />
      {question.helperText ? (
        <span className="ndx-muted font-normal">{question.helperText}</span>
      ) : null}
    </label>
  );
}

function QuestionLabel({ label }: { label: string }) {
  const match = label.match(/^(.*)\s(\((?:Art\.|Annex)[\s\S]*\))$/);
  if (!match) return <>{label}</>;
  const [, plainLabel, legalReference] = match;
  return (
    <span className="inline-flex items-center gap-1">
      <span>{plainLabel}</span>
      <HelpTooltip label={`Legal reference for ${plainLabel}`}>
        {legalReference.slice(1, -1)}
      </HelpTooltip>
    </span>
  );
}
