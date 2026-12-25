import { useEffect, useId, useRef, type ReactNode } from 'react';
// Evidence preview UI.
import { Button } from '@/shared/components/ui/button';

interface DocumentPreviewModalProps {
  isOpen: boolean;
  title: string;
  url: string | null;
  isLoading: boolean;
  onClose: () => void;
  details?: ReactNode;
}

export function DocumentPreviewModal({
  isOpen,
  title,
  url,
  isLoading,
  onClose,
  details,
}: DocumentPreviewModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  useEffect(() => {
    const element = dialog.current;
    if (!element || !isOpen) return;
    if (!element.open) element.showModal?.();
    return () => {
      if (element.open) element.close();
    };
  }, [isOpen]);
  if (!isOpen) return null;
  return (
    <dialog
      ref={dialog}
      aria-labelledby={headingId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className={`w-[calc(100%_-_2rem)] overflow-hidden rounded-2xl border border-slate-200 bg-white p-0 shadow-2xl backdrop:bg-slate-900/65 ${details ? 'max-w-7xl' : 'max-w-4xl'}`}
    >
      <header className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
        <h2 id={headingId} className="text-lg font-semibold text-slate-900">
          {title}
        </h2>
        <Button onClick={onClose} variant="outline" size="sm">
          Close
        </Button>
      </header>
      <div
        className={`max-h-[80vh] overflow-auto ${details ? 'lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(23rem,39%)]' : ''}`}
      >
        <div className="h-[54vh] min-w-0 bg-slate-50 p-3 lg:h-[75vh]">
          {isLoading ? (
            <p className="p-3 text-slate-500" role="status">
              Loading PDF preview…
            </p>
          ) : url ? (
            <iframe
              title={`${title} PDF`}
              src={url}
              className="h-full w-full rounded-lg border border-slate-200"
            />
          ) : (
            <p className="p-3 text-slate-500">PDF preview unavailable.</p>
          )}
        </div>
        {details && (
          <aside
            aria-label="Document details"
            className="overflow-auto border-slate-200 p-4 lg:max-h-[75vh] lg:border-l"
          >
            {details}
          </aside>
        )}
      </div>
    </dialog>
  );
}
