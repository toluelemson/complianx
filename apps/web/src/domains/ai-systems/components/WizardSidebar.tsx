import {
  STEP_CONFIG,
  TRACKABLE_STEP_COUNT,
  type StepField,
} from '@/domains/ai-systems/constants/steps';
import type { SectionWithMeta } from '@complianx/contracts/ai-systems';
import { CheckCircle2, ChevronRight } from 'lucide-react';
import { Select } from '@/shared/components/ui/select';

interface WizardSidebarProps {
  completionRate: number;
  completedCount: number;
  completedSteps: Set<string>;
  sectionByName: Map<string, SectionWithMeta>;
  incompleteFieldsByStep: Map<string, StepField[]>;
  activeStepId: string;
  setActiveStepId: (id: string) => void;
  /** Kept for story/test compatibility; workspace navigation lives in AppShell. */
  projectQuery?: unknown;
}

export function WizardSidebar({
  completionRate,
  completedCount,
  sectionByName,
  incompleteFieldsByStep,
  activeStepId,
  setActiveStepId,
}: WizardSidebarProps) {

  return <aside className="ndx-doc-nav">
    <div className="ndx-surface ndx-doc-sections">
      <div className="ndx-section-heading">
        <h2>Project details</h2>
        <div className="ndx-progress">
          <small>{completedCount} of {TRACKABLE_STEP_COUNT} sections complete</small>
          <progress aria-label="Documentation progress" value={completionRate} max={100}/>
        </div>
      </div>
      <nav aria-label="Project sections">
        {STEP_CONFIG.map(step => {
          const missing = incompleteFieldsByStep.get(step.id)?.length ?? 0;
          const section = sectionByName.get(step.id);
          const isComplete = step.fields.length > 0 && !missing;
          return <button key={step.id} className="ndx-row" type="button" onClick={() => setActiveStepId(step.id)}
            aria-current={activeStepId === step.id ? 'step' : undefined}>
            <span><strong>{step.title}</strong>
              {step.fields.length > 0 && <small>{isComplete ? 'Complete' : missing + ' missing'}{section?.updatedAt && ' · ' + new Date(section.updatedAt).toLocaleDateString()}</small>}
            </span>
            {isComplete ? <CheckCircle2 size={17} className="ndx-doc-check"/> : <ChevronRight size={16}/>}
          </button>;
        })}
      </nav>
      <div className="ndx-doc-mobile">
        <Select aria-label="Project section" value={activeStepId} onChange={event => setActiveStepId(event.target.value)}>
          {STEP_CONFIG.map(step => <option key={step.id} value={step.id}>{step.title}</option>)}
        </Select>
      </div>
    </div>
  </aside>;
}
