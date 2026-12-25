import { Input } from '@/shared/components/ui/input';
import { Select } from '@/shared/components/ui/select';
import { Textarea } from '@/shared/components/ui/textarea';
import { sectionTitle } from '../constants/steps';
import type { useEvidenceUpload } from '../hooks/useEvidenceUpload';

export function EvidenceFields({ entry, disabled }: { entry: ReturnType<typeof useEvidenceUpload>; disabled: boolean }) {
  return <fieldset className="ndx-evidence-fields" disabled={disabled}>
    <label className="ndx-field">Evidence file
      <Input type="file" aria-required="true" accept=".pdf,.doc,.docx,.txt,.md,.markdown,.csv,.json" onChange={event => entry.setFile(event.target.files?.[0])}/>
    </label>
    <small>PDF, DOC, DOCX, TXT, CSV or JSON up to 25 MB</small>
    {entry.error && <p role="alert" className="ndx-notice">{entry.error}</p>}
    {entry.sections.length > 1 ? <label className="ndx-field">Project section
      <Select value={entry.sectionId} onChange={event => entry.setSectionId(event.target.value)} required>
        {entry.sections.map(section => <option value={section.id} key={section.id}>{sectionTitle(section.name)}</option>)}
      </Select>
    </label> : <small>Saved in {sectionTitle(entry.sections[0]?.name ?? 'system_overview')}</small>}
    <details>
      <summary>File details</summary>
      <div className="ndx-evidence-fields">
        <label className="ndx-field">Source
          <Input value={entry.source} onChange={event => entry.setSource(event.target.value)} placeholder="System of record"/>
        </label>
        <label className="ndx-field">Description
          <Textarea rows={2} value={entry.description} onChange={event => entry.setDescription(event.target.value)}/>
        </label>
        <label className="ndx-field">Expires on
          <Input type="date" value={entry.expiresAt} onChange={event => entry.setExpiresAt(event.target.value)}/>
        </label>
      </div>
    </details>
  </fieldset>;
}
