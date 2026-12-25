import { Dialog } from '@/shared/components/ui/dialog';
import { OrganizationContext, SystemProfileForm, type NewProjectFormValues } from './SystemProfileForm';
import type { getOrganizationProfile } from '../api';

export type { NewProjectFormValues } from './SystemProfileForm';

interface NewProjectModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (values: NewProjectFormValues, continueToAssessment: boolean) => void;
  isSubmitting?: boolean;
  error?: string;
  owner?: string;
  organizationProfile?: Awaited<ReturnType<typeof getOrganizationProfile>>;
}

export function NewProjectModal({
  isOpen, onClose, onSubmit, isSubmitting, organizationProfile, error, owner,
}: NewProjectModalProps) {
  if (!isOpen) return null;
  return (
    <Dialog title="Register an AI system" busy={isSubmitting} className="ndx-dialog-wide" onClose={onClose}>
      <div className="ndx-split">
        <SystemProfileForm organization={organizationProfile} busy={isSubmitting} error={error}
          onCancel={onClose} onSave={onSubmit}/>
        <OrganizationContext organization={organizationProfile} owner={owner}/>
      </div>
    </Dialog>
  );
}
