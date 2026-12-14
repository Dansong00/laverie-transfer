"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

type Props = {
  open: boolean; onClose: () => void; title: string; closeLabel: string; children: ReactNode;
  hideTitle?: boolean; hideCancel?: boolean; className?: string;
};

export function Sheet({ open, onClose, title, closeLabel, children, hideTitle = false, hideCancel = false, className }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const element = dialog.current;
    if (open && element && !element.open) element.showModal();
    return () => {
      try {
        if (element?.open) element.close();
      } catch { /* The dialog can already be gone when the sheet unmounts. */ }
    };
  }, [open]);

  return <dialog ref={dialog} className={className ? `sheet ${className}` : "sheet"} aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
    }}>
    <h2 id={heading} className={hideTitle ? "sr-only" : undefined}>{title}</h2>
    {children}
    {!hideCancel && <button type="button" className="sheet-cancel" onClick={onClose}>{closeLabel}</button>}
  </dialog>;
}
