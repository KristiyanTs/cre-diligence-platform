"use client";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { Icon } from "./icons.tsx";

interface Props { title: string; subtitle?: string; onClose: () => void; children: ReactNode }

/** A dialog over the page, or a sheet from the bottom on a phone. The browser keeps the focus inside and returns it on closing. */
export function Sheet({ title, subtitle, onClose, children }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    // Closing before React removes it is what returns the focus to the button that opened it.
    element?.showModal();
    return () => element?.close();
  }, []);
  // The content can change while it is open, for example from a record to a page.
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [title, subtitle]);
  return (
    <dialog
      ref={dialog} className="sheet text-ink" aria-labelledby="sheet-title" onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === dialog.current) onClose(); }}
    >
      <div className="p-5 sm:p-6">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 ref={heading} id="sheet-title" tabIndex={-1} className="text-xl leading-tight font-extrabold tracking-tight wrap-anywhere">{title}</h2>
            {subtitle && <p className="mt-1 text-[15px] text-soft">{subtitle}</p>}
          </div>
          <button type="button" aria-label="Close" className="grid size-11 shrink-0 place-items-center rounded-full bg-plain-soft hover:bg-line" onClick={onClose}><Icon name="cross" className="size-5" /></button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
