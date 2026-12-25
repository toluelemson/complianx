import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Download, Eye } from 'lucide-react';
import { Button } from '@/shared/components/ui/button';
import { Dialog } from '@/shared/components/ui/dialog';
import { downloadArtifact, downloadDocument } from '../api';
import { downloadEvidence } from '../lib/download-evidence';

type FileItem = { id: string; originalName: string } | { id: string; type: string };
type Preview = { kind: 'pdf'; url: string } | { kind: 'text'; content: string; truncated: boolean };

export function PreviewContent({ file, name }: { file: FileItem; name: string }) {
  const [preview, setPreview] = useState<Preview>();
  const [failed, setFailed] = useState(false);
  const artifact = 'originalName' in file;
  const id = file.id;
  useEffect(() => {
    let active = true;
    let url = '';
    async function read() {
      const blob = artifact ? await downloadArtifact(id) : await downloadDocument(id);
      if (!active) return;
      if (artifact && /\.(txt|csv|json)$/i.test(name)) {
        const limit = 256 * 1024;
        const content = await blob.slice(0, limit).text();
        if (active) setPreview({kind: 'text', content, truncated: blob.size > limit});
        return;
      }
      const signature = await blob.slice(0, 5).text();
      if (!active) return;
      if (signature !== '%PDF-') throw new Error('Unsupported file');
      url = URL.createObjectURL(new Blob([blob], {type:'application/pdf'}));
      setPreview({kind: 'pdf', url});
    }
    void read().catch(() => { if (active) setFailed(true); });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [artifact, id, name]);
  if (failed) return <p role="alert" className="ndx-notice">Preview unavailable. Download the file to open it.</p>;
  if (!preview) return <p role="status">Loading preview…</p>;
  return preview.kind === 'pdf'
    ? <iframe className="ndx-preview" title={name} src={preview.url}/>
    : <><pre className="ndx-preview ndx-preview-text">{preview.content}</pre>
      {preview.truncated && <small>Download the file to see the full text.</small>}</>;
}

export function FileActions({ file, name, showPreview = true }: { file: FileItem; name: string; showPreview?: boolean }) {
  const [preview, setPreview] = useState(false);
  const download = useMutation({ mutationFn: () => downloadEvidence(file) });
  const previewable = !('originalName' in file) || /\.(pdf|txt|csv|json)$/i.test(file.originalName);
  const button = <Button type="button" variant="outline" size="sm" disabled={download.isPending}
    aria-label={'Download ' + name} onClick={() => download.mutate()}>
    <Download size={15}/>{download.isPending ? 'Downloading…' : 'Download'}
  </Button>;
  return <>
    <div className="flex flex-wrap gap-2">
      {previewable && showPreview && <Button type="button" size="sm" variant="outline" aria-label={'Preview ' + name} onClick={() => setPreview(true)}>
        <Eye size={15}/>Preview
      </Button>}
      {button}
    </div>
    {!preview && download.isError && <p role="alert" className="ndx-notice">Could not download the file. Try again.</p>}
    {preview && <Dialog title={name} onClose={() => setPreview(false)} className="ndx-dialog-wide">
      <PreviewContent file={file} name={name}/>
      {download.isError && <p role="alert" className="ndx-notice">Could not download the file. Try again.</p>}
      <div className="ndx-actions">{button}</div>
    </Dialog>}
  </>;
}
