"use client";

import { useEffect, useId, useState } from "react";

/**
 * Whether a form on the day editor holds an edit it has not saved (M3-14).
 *
 * **One model for the whole screen, chosen by the owner on 2026-12-29: explicit save, marked.**
 * Every form keeps its button, and this is what makes the state between pressing it and not
 * visible — `SaveState` draws "unsaved" where it draws "saved", and `LeaveGuard` asks before a
 * reader walks away from one. Autosave was the alternative and was turned down: writes here fail
 * loudly rather than queue (docs/adr/0004), and a save fired on blur fails after the reader has
 * already moved on to the next field.
 *
 * **It compares what the fields hold with what they held at the last save, and does not count
 * keystrokes**, so typing a character and deleting it again is not an unsaved edit. The fields are
 * read out of the DOM, which is the one thing true of every form here: some are controlled, some
 * are not, the schedule row's fields sit outside their form and join it by `form=`, and two selects
 * are remounted by key after every answer. `form.elements` includes the `form=` fields. Hidden
 * inputs are left out, because `changed` (`touched.ts`) is re-rendered after the event this reads
 * on, and the rest never change.
 *
 * **On a save the baseline becomes what was sent, read at submit**, so a character typed while the
 * request is in flight still reads unsaved when it lands — PR #128's review found the first version
 * reading the baseline after the answer, which folded that character in and let `LeaveGuard` wave
 * the reader off with it unsent. An add form (`clears`) is the exception: it empties itself on a
 * save, so its baseline is the emptied fields, read a frame after the answer, once React's own form
 * reset and the clearing have both committed. On a refusal the baseline stays, so the edit still
 * reads unsaved under the message, and the fields are re-read a frame later in case the reset moved
 * one.
 *
 * **That reset is why the two +1 checkboxes are keyed on the answer count.** The reset restores a
 * checkbox to its `defaultChecked`, which React sets only at mount for a controlled one, so a ticked
 * +1 snapped back in the DOM while state still said ticked. Reproduced on `next dev` from PR #128's
 * review finding: tick +1 on a saved row, save, type a letter and delete it, and the row read
 * unsaved with `defaultChecked` false. The same shape AGENTS.md measured for a `<select>`, and the
 * same fix: a remount on every answer rebuilds the box from state. Writing `defaultChecked` in the
 * change handler was tried first and broke the add row, whose box was cleared by state while its
 * `defaultChecked` stayed ticked — it read unsaved straight after an ADD.
 */
export function useUnsaved(state: { status: string }, saved: boolean, clears = false) {
  // State rather than a ref, so the hook's answer can be read in render — the form arrives
  // through a callback ref, and its arrival is a render like any other.
  const [form, setForm] = useState<HTMLFormElement | null>(null);
  const [baseline, setBaseline] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<string | null>(null);

  useEffect(() => {
    // On mount `state` is the resting value, which is a baseline as much as a save is.
    const resting = state.status === "idle";
    const frame = requestAnimationFrame(() => {
      if (!form) {
        return;
      }

      const now = fieldsOf(form);

      if (resting || (saved && (clears || submitted === null))) {
        setBaseline(now);
      } else if (saved) {
        setBaseline(submitted);
      }

      setCurrent(now);
    });

    return () => cancelAnimationFrame(frame);
    // `submitted` is read, not reacted to: it changes at submit, and the answer is what this waits on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, state, saved, clears]);

  const dirty = baseline !== null && current !== null && current !== baseline;

  useLeaveGuard(dirty);

  return {
    /** The `ref` of the `<form>`. */
    form: setForm,
    dirty,
    /** On the form, or on whatever element contains its fields. */
    onChange() {
      if (form) {
        setCurrent(fieldsOf(form));
      }
    },
    /** On the `<form>`: what is sent, read before React's reset can move anything. */
    onSubmit() {
      if (form) {
        setSubmitted(fieldsOf(form));
      }
    },
  };
}

function fieldsOf(form: HTMLFormElement): string {
  return JSON.stringify(
    Array.from(form.elements).flatMap((element) => {
      if (element instanceof HTMLInputElement) {
        if (element.type === "hidden" || element.type === "submit") {
          return [];
        }

        return element.type === "checkbox" || element.type === "radio"
          ? [[element.name, element.checked]]
          : [[element.name, element.value]];
      }

      if (element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) {
        return [[element.name, element.value]];
      }

      return [];
    }),
  );
}

/**
 * The forms on this page holding an unsaved edit, by `useId`.
 *
 * Module state rather than a context, because nothing renders from it: it is read only by the
 * listeners `LeaveGuard` installs, at the moment somebody clicks or unloads. A form removes itself
 * when it is saved or unmounts.
 */
const unsaved = new Set<string>();

function useLeaveGuard(dirty: boolean) {
  const id = useId();

  useEffect(() => {
    if (!dirty) {
      return;
    }

    unsaved.add(id);

    return () => {
      unsaved.delete(id);
    };
  }, [dirty, id]);
}

const LEAVE = "You have changes on this day that are not saved. Leave without saving them?";

/**
 * Asks before the reader leaves the editor with an unsaved edit on it (M3-14).
 *
 * **Two exits, and they are caught in two different ways.** Reloading, closing the tab and typing
 * an address unload the document, so `beforeunload` covers them, and the browser words that prompt
 * itself. The links on the page — the day rail, the back chevron, PREVIEW SHEET, a stay filed on
 * another Day — are client navigations that unload nothing. So a click on a same-origin link is
 * caught in the capture phase on `document`, which runs before React's own listener at the root,
 * and stopping it there means `next/link` never sees it.
 *
 * **Not covered: the browser's Back button.** Inside the app that is a client navigation too, and
 * the router gives no way to refuse one. The unsaved mark beside the form is what is left.
 */
export function LeaveGuard() {
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (unsaved.size > 0) {
        event.preventDefault();
        event.returnValue = "";
      }
    };

    const click = (event: MouseEvent) => {
      if (
        unsaved.size === 0 ||
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }

      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;

      if (
        !(link instanceof HTMLAnchorElement) ||
        link.target === "_blank" ||
        link.origin !== location.origin
      ) {
        return;
      }

      if (!window.confirm(LEAVE)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", click, true);

    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", click, true);
    };
  }, []);

  return null;
}
