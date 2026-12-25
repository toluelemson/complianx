import { useCallback, useEffect, useRef, useState } from 'react';
import { downloadDocument } from '../api';

export function useDocumentFilePreview<T extends { id: string }>() {
  const [previewDoc, setPreviewDoc] = useState<T | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const request = useRef(0);
  const urlRef = useRef<string | null>(null);

  const closePreview = useCallback(() => {
    request.current += 1;
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    setPreviewDoc(null);
    setPreviewUrl(null);
    setPreviewLoading(false);
  }, []);
  useEffect(
    () => () => {
      request.current += 1;
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );

  const handlePreview = useCallback(async (doc: T) => {
    const requestId = ++request.current;
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    setPreviewDoc(doc);
    setPreviewUrl(null);
    setPreviewLoading(true);
    try {
      const blob = await downloadDocument(doc.id);
      if (request.current !== requestId || blob.type !== 'application/pdf')
        return;
      const url = URL.createObjectURL(blob);
      urlRef.current = url;
      setPreviewUrl(url);
    } catch {
      // Keep the version details available when its file cannot be opened.
    } finally {
      if (request.current === requestId) setPreviewLoading(false);
    }
  }, []);

  return {
    previewDoc,
    previewUrl,
    previewLoading,
    handlePreview,
    closePreview,
  };
}
