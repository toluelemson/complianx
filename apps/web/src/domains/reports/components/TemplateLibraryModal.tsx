// Report template library UI.
import { useState } from 'react';
import { Button } from '@/shared/components/ui/button';
import { Dialog } from '@/shared/components/ui/dialog';
import { Input } from '@/shared/components/ui/input';
import { Select } from '@/shared/components/ui/select';
import type { TemplateItem } from '@complianx/contracts/ai-systems';

interface TemplateLibraryModalProps {
  open: boolean;
  onClose: () => void;
  templates: TemplateItem[];
  selectedTemplates: Set<string>;
  toggleSelection: (id: string) => void;
  bulkAction: '' | 'share' | 'unshare' | 'delete';
  setBulkAction: (value: '' | 'share' | 'unshare' | 'delete') => void;
  executeBulkAction: () => void;
  updateTemplate: (payload: {
    templateId: string;
    updates: { name?: string; category?: string; shared?: boolean };
  }) => void;
  deleteTemplate: (templateId: string) => void;
  userId?: string;
  pending: boolean;
}

const TemplateLibraryModal = ({
  open,
  onClose,
  templates,
  selectedTemplates,
  toggleSelection,
  bulkAction,
  setBulkAction,
  executeBulkAction,
  updateTemplate,
  deleteTemplate,
  userId,
  pending,
}: TemplateLibraryModalProps) => {
  type Edit = { name?: string; category?: string; shared?: boolean };
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [deleting, setDeleting] = useState<TemplateItem | 'selection'>();
  if (!open) return null;

  function change(id: string, patch: Edit) {
    setEdits((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  }

  return (
    <Dialog
      title="Template library"
      onClose={onClose}
      className="ndx-dialog-wide"
      busy={pending}
    >
      {templates.length === 0 && (
        <p className="ndx-muted">No templates for this section yet.</p>
      )}
      {templates.map((template) => {
        const owner = template.ownerId === userId;
        const values = {
          name: edits[template.id]?.name ?? template.name,
          category: edits[template.id]?.category ?? template.category ?? '',
          shared: edits[template.id]?.shared ?? template.shared ?? false,
        };
        return (
          <section key={template.id} className="ndx-stack ndx-surface ndx-pad">
            <div className="ndx-between">
              <label className="flex items-center gap-2">
                {owner && (
                  <input
                    type="checkbox"
                    checked={selectedTemplates.has(template.id)}
                    disabled={pending}
                    onChange={() => toggleSelection(template.id)}
                  />
                )}
                <strong>{template.name}</strong>
              </label>
              <small>
                {owner
                  ? 'Owned by you'
                  : `Shared by ${template.owner?.email ?? 'another member'}`}
              </small>
            </div>
            {owner ? (
              <fieldset disabled={pending} className="ndx-form-grid">
                <label className="ndx-field">
                  Name
                  <Input
                    required
                    value={values.name}
                    onChange={(event) =>
                      change(template.id, { name: event.target.value })
                    }
                  />
                </label>
                <label className="ndx-field">
                  Category
                  <Input
                    value={values.category}
                    onChange={(event) =>
                      change(template.id, { category: event.target.value })
                    }
                  />
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={values.shared}
                    onChange={(event) =>
                      change(template.id, { shared: event.target.checked })
                    }
                  />
                  Share with organization
                </label>
                <div className="ndx-actions">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setDeleting(template)}
                  >
                    Delete
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!values.name.trim()}
                    onClick={() =>
                      updateTemplate({
                        templateId: template.id,
                        updates: { ...values, name: values.name.trim() },
                      })
                    }
                  >
                    Save
                  </Button>
                </div>
              </fieldset>
            ) : (
              template.category && <small>{template.category}</small>
            )}
          </section>
        );
      })}
      {selectedTemplates.size > 0 && (
        <div className="ndx-between">
          <small>{selectedTemplates.size} selected</small>
          <div className="ndx-actions">
            <Select
              aria-label="Bulk action"
              value={bulkAction}
              disabled={pending}
              onChange={(event) =>
                setBulkAction(
                  event.target.value as TemplateLibraryModalProps['bulkAction'],
                )
              }
            >
              <option value="">Bulk action</option>
              <option value="share">Share</option>
              <option value="unshare">Unshare</option>
              <option value="delete">Delete</option>
            </Select>
            <Button
              disabled={!bulkAction || pending}
              onClick={() =>
                bulkAction === 'delete'
                  ? setDeleting('selection')
                  : executeBulkAction()
              }
            >
              Apply
            </Button>
          </div>
        </div>
      )}
      {deleting && (
        <Dialog
          title="Delete templates?"
          onClose={() => setDeleting(undefined)}
        >
          <p>
            Delete{' '}
            {deleting === 'selection'
              ? `${selectedTemplates.size} selected templates`
              : deleting.name}{' '}
            from the library?
          </p>
          <div className="ndx-actions">
            <Button variant="outline" onClick={() => setDeleting(undefined)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (deleting === 'selection') executeBulkAction();
                else deleteTemplate(deleting.id);
                setDeleting(undefined);
              }}
            >
              Delete
            </Button>
          </div>
        </Dialog>
      )}
    </Dialog>
  );
};

export default TemplateLibraryModal;
