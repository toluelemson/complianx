import { useState } from 'react';
import type { ProjectDetail } from '@complianx/contracts/ai-systems';
import { saveProjectSection, uploadArtifact } from '../api';
import { evidenceFileError } from '../lib/requirement-evidence';

export function useEvidenceUpload(project: ProjectDetail) {
  const sections = project.sections ?? [];
  const [file, setFile] = useState<File>();
  const [sectionId, setSectionId] = useState(
    sections.find(item => item.name === 'system_overview')?.id ?? sections[0]?.id ?? '',
  );
  const [source, setSource] = useState('');
  const [description, setDescription] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const error = file ? evidenceFileError(file) : null;
  const ready = Boolean(file && !error && (sectionId || !sections.length));
  async function upload() {
    if (!file || !ready) throw new Error('Choose a supported file.');
    const section = sectionId || (await saveProjectSection(project.id, {
      name: 'system_overview', content: {}, createIfMissing: true,
    })).id;
    return uploadArtifact(project.id, {
      sectionId: section, file, source: source.trim(), description: description.trim(), expiresAt,
    });
  }
  return {
    file, setFile, error, ready, upload, sections, sectionId, setSectionId,
    source, setSource, description, setDescription, expiresAt, setExpiresAt,
  };
}
