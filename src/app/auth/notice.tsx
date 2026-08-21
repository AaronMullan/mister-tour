import type { ReactNode } from "react";

/**
 * Something went wrong, said plainly (M1c-01).
 *
 * The palette has no alarm colour and that is deliberate: it is a closed system of three roles,
 * and orange has exactly three uses, none of which is this. So a failure is a panel with a rule
 * around it and the sentence doing the work, which on a screen this quiet is loud enough.
 *
 * `live` is not a style knob and getting it wrong fails silently. `role="alert"` is announced when
 * the element is *inserted* into a document that is already there — right for a failure that comes
 * back from a submit, and the default. A notice that is present in the initial HTML has no
 * insertion to announce, so marking it as an alert buys nothing and quietly reads as if it did.
 * That one is left as ordinary content and reached by reading the page, which is why the field
 * below it gives up its `autoFocus` whenever it is on screen — landing in the input would skip
 * straight past the only explanation of why the link did not work.
 */
export function AuthNotice({ children, live = true }: { children: ReactNode; live?: boolean }) {
  return (
    <p
      role={live ? "alert" : undefined}
      className="bg-panel border-rule text-ink-soft text-14 border px-4 py-3 text-pretty"
    >
      {children}
    </p>
  );
}
