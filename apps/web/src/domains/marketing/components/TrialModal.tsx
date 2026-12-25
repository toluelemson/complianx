import { Button } from '@/shared/components/ui/button';
import { Dialog } from '@/shared/components/ui/dialog';
import { MarketingEnterpriseDemoLink, MarketingSubmitSystemLink } from './MarketingTrackedLinks';

interface TrialModalProps {
  isOpen: boolean;
  onClose: () => void;
  source?: 'video' | 'exit' | 'scroll';
  onPrimaryAction?: () => void;
  onSecondaryAction?: () => void;
}

const prompts = {
  video: { heading: 'Request a documentation package', source: 'trial_modal_video' },
  scroll: { heading: 'Start with Neuraldocx', source: 'trial_modal_scroll' },
  exit: { heading: 'Get help with your first assessment', source: 'trial_modal_exit' },
} as const;

export function TrialModal({ isOpen, onClose, source = 'scroll', onPrimaryAction, onSecondaryAction }: TrialModalProps) {
  if (!isOpen) return null;
  const prompt = prompts[source];
  return (
    <Dialog title={prompt.heading} onClose={onClose}>
      <p>Share your system’s intended use and data sources so our team can scope the work with you.</p>
      <div className="ndx-actions">
        <Button asChild variant="outline">
          <MarketingEnterpriseDemoLink source={prompt.source} onClick={onSecondaryAction}>Book a call</MarketingEnterpriseDemoLink>
        </Button>
        <Button asChild>
          <MarketingSubmitSystemLink source={prompt.source} onClick={onPrimaryAction}>Submit your system</MarketingSubmitSystemLink>
        </Button>
      </div>
    </Dialog>
  );
}
