import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/shared/utilities/utils';

type Props = {
  label: string;
  trigger: ReactNode;
  children: ReactNode;
  className?: string;
  onOpen?: () => void;
};

export function Menu({ label, trigger, children, className, onOpen }: Props) {
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    function closeOutside(event: PointerEvent) {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);

  return (
    <div
      ref={container}
      className={cn('ndx-menu', className)}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={event => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation();
          setOpen(false);
          button.current?.focus();
        }
      }}
    >
      <button
        ref={button}
        type="button"
        aria-label={label}
        title={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        className="ndx-menu-trigger"
        onClick={() => {
          if (!open) onOpen?.();
          setOpen(!open);
        }}
      >
        {trigger}
      </button>
      {open && (
        <div
          id={id}
          className="ndx-menu-panel"
          onClick={event => {
            if (event.target instanceof Element && event.target.closest('a, button:not([data-keep-open])')) {
              setOpen(false);
            }
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}
