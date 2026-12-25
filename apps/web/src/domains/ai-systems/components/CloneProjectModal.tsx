import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Dialog } from '@/shared/components/ui/dialog';
import { Input } from '@/shared/components/ui/input';

type CloneProjectModalProps = {
  isOpen: boolean;
  projectName: string;
  defaultName: string;
  isSubmitting: boolean;
  onClose: () => void;
  onSubmit: (name: string) => void;
};

export function CloneProjectModal({ isOpen, ...props }: CloneProjectModalProps) {
  return isOpen ? <CloneForm key={props.defaultName} {...props}/> : null;
}

function CloneForm({ defaultName, projectName, isSubmitting, onClose, onSubmit }: Omit<CloneProjectModalProps, 'isOpen'>) {
  const [name, setName] = useState(defaultName);
  return (
    <Dialog title="Duplicate AI system" busy={isSubmitting} onClose={onClose}>
      <p>Use the control structure from {projectName} as a starting point for the new system.</p>
      <form className="space-y-4" onSubmit={event => {
        event.preventDefault();
        if (name.trim() && !isSubmitting) onSubmit(name.trim());
      }}>
        <label className="ndx-field">New system name
          <Input value={name} onChange={event => setName(event.target.value)} required/>
        </label>
        <div className="ndx-actions">
          <Button type="button" onClick={onClose} variant="outline" disabled={isSubmitting}>Cancel</Button>
          <Button type="submit" disabled={!name.trim() || isSubmitting}>{isSubmitting ? 'Creating…' : 'Create system'}</Button>
        </div>
      </form>
    </Dialog>
  );
}
