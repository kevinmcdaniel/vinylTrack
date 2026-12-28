'use client';

import { useEffect, useRef } from 'react';
import { useFormStatus } from 'react-dom';

const primary = 'self-start rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-text disabled:opacity-60';

/** Long enough for React to turn the button off after the first submit. */
const GAP_MS = 500;

/**
 * A server action form's submit button that turns off and says so while the
 * form is being sent (#191), so a slow save doesn't look dead and a second tap
 * can't save twice. Before scripts load it is an ordinary submit button.
 */
export default function SubmitButton({ children, pendingLabel }: { children: React.ReactNode; pendingLabel: string }) {
  const { pending } = useFormStatus();
  const button = useRef<HTMLButtonElement>(null);

  // `disabled` only lands at React's next render; a submit before that would
  // queue the action again. Stopped at the form, before React hears of it. By
  // time rather than a flag, so a submit that never ran can't jam the form.
  useEffect(() => {
    const form = button.current?.form;
    if (!form) return;
    let last = -Infinity;
    const once = (e: SubmitEvent) => {
      if (e.timeStamp - last < GAP_MS) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      last = e.timeStamp;
    };
    form.addEventListener('submit', once);
    return () => form.removeEventListener('submit', once);
  }, []);

  return (
    <button ref={button} type="submit" disabled={pending} aria-live="polite" className={primary}>
      {pending ? pendingLabel : children}
    </button>
  );
}
