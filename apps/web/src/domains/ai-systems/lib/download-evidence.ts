import { downloadArtifact, downloadDocument } from '../api';

export async function downloadEvidence(
  file: { id: string; originalName: string } | { id: string; type: string },
) {
  const artifact = 'originalName' in file;
  const blob = artifact
    ? await downloadArtifact(file.id)
    : await downloadDocument(file.id);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = artifact ? file.originalName : file.type + '.pdf';
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    URL.revokeObjectURL(url);
  }
}
