import type { DocumentReadiness } from '@complianx/contracts/ai-systems';
import { DOCUMENT_LABELS } from '../constants/documents';

const scopeLabels: Record<DocumentReadiness['applicability'], string> = {
  RECORDED_SCOPE: 'Annex IV applies in the recorded assessment',
  OUTSIDE_RECORDED_SCOPE: 'Outside the scope recorded in the assessment',
  REQUIRES_REVIEW: 'Annex IV applicability requires review',
  GENERAL: 'General documentation',
};

const checkLabels = {
  CAPTURED: 'Information recorded',
  MISSING: 'Information missing',
  VERIFY_APPLICABILITY: 'Check applicability',
  OUTSIDE_RECORDED_SCOPE: 'Outside recorded scope',
} as const;

const evidenceLabels = {
  APPROVED_LINKS: 'Approved evidence links recorded',
  DOCUMENTED: 'Documentation references recorded',
  MISSING: 'Evidence needed',
} as const;

export function DocumentReadinessPanel({
  documents,
}: {
  documents: DocumentReadiness[];
}) {
  return (
    <div className="space-y-3">
      {documents.map((document) => (
        <section
          key={document.documentType}
          className="rounded-xl border border-slate-200 p-4"
        >
          <h4 className="text-sm font-semibold text-slate-900">
            {DOCUMENT_LABELS[document.documentType] ?? document.documentType}
          </h4>
          <p className="mt-1 text-sm text-slate-700">
            {scopeLabels[document.applicability]}
          </p>
          {document.applicableChecks > 0 ? (
            <p className="mt-1 text-sm text-slate-700">
              {document.capturedChecks} of {document.applicableChecks}{' '}
              documentation checks have recorded information.
            </p>
          ) : null}
          <p className="mt-1 text-sm text-slate-700">
            {document.status === 'insufficient'
              ? 'Add the basic information to generate this draft.'
              : document.status === 'partial'
                ? 'You can generate a draft with the gaps listed below.'
                : 'Ready for draft generation.'}
          </p>
          <details className="mt-3">
            <summary className="cursor-pointer text-sm font-semibold text-slate-700">
              Coverage by section
            </summary>
            <ul className="mt-2 grid gap-2">
              {document.sections.map((section) => (
                <li
                  key={section.id}
                  className="border-t border-slate-200 pt-2 text-sm"
                >
                  <p className="font-medium text-slate-900">{section.title}</p>
                  <p className="text-slate-600">
                    {evidenceLabels[section.evidenceStatus]}
                  </p>
                  <ul className="mt-1 space-y-1 text-slate-700">
                    {section.checks.map((check) => (
                      <li key={check.id}>
                        {check.reference ? `${check.reference} · ` : ''}
                        {check.label} · {checkLabels[check.status]}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </details>
        </section>
      ))}
    </div>
  );
}
