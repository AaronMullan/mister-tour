"use client";

import { useActionState, useEffect, useRef, useState } from "react";

import { PanelButton } from "@/components/panel-button";
import { cn } from "@/lib/cn";
import { MAX_QUESTION_CHARACTERS } from "@/lib/tour/paste";

import { WarningIcon } from "../icons";
import { askAboutTour } from "./actions";
import { READ_BY_AI_ID, ReadByAi } from "./read-by-ai";
import { IDLE } from "./source-state";

/**
 * The box for asking about the Tour (M2-68, #35; docs/adr/0006), drawn for somebody on the Tour who
 * is not its admin. Text only and one action: a question goes to `askAboutTour`, and the question and
 * its answer come back as one card in the Thread above.
 *
 * **Its own component rather than a mode of `SourceBox`**, which holds a file input, the chip naming
 * a pending card, the sorter's hold and the clarifying question's buttons. None of those apply to
 * somebody who cannot drop a Source in, and a box that carries them switched off is four more states
 * nobody here can reach.
 *
 * **The text is controlled for the reason `SourceBox`'s is**: React resets a form's fields when a
 * Server Function answers (AGENTS.md), so a question that did not get an answer would be wiped out
 * of the box the notice says it is still in. The refill follows the answer during render, as
 * `SourceBox` explains.
 */
export function QuestionBox({ tourId }: { tourId: string }) {
  const [state, formAction, pending] = useActionState(askAboutTour, IDLE);
  const [text, setText] = useState("text" in state ? state.text : "");
  const [answered, setAnswered] = useState(state);
  const notice = useRef<HTMLParagraphElement>(null);

  if (answered !== state) {
    setAnswered(state);
    // A failure hands the question back; `sent` empties the box, because it is the card above now.
    setText("text" in state ? state.text : "");
  }

  // The notice is why nothing happened, so it takes focus, as `SourceBox`'s does.
  useEffect(() => {
    notice.current?.focus();
  }, [state]);

  const over = text.trim().length > MAX_QUESTION_CHARACTERS;

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="tour" value={tourId} />

      {"message" in state && (
        <p
          ref={notice}
          tabIndex={-1}
          role="status"
          className="border-rule bg-panel text-ink-soft text-14 flex items-start gap-2.5 border p-3.5 text-pretty"
        >
          <span className="text-unresolved mt-0.5 shrink-0">
            <WarningIcon size={15} />
          </span>
          {state.message}
        </p>
      )}

      <label className="flex flex-col gap-2.5">
        <span className="font-label text-dim text-13 tracking-20 uppercase">Your question</span>
        <textarea
          name="text"
          rows={3}
          value={text}
          onChange={(event) => setText(event.target.value)}
          // Read-only while it is being answered, not disabled, so the question stays selectable.
          readOnly={pending}
          placeholder="Ask about the tour — “what time is soundcheck on the 2nd?”"
          className={cn(
            "bg-panel border-rule focus:border-blue text-ink-soft text-15 placeholder:text-faint",
            "resize-y border p-3.5 leading-relaxed",
          )}
          aria-describedby={READ_BY_AI_ID}
        />
      </label>

      <ReadByAi />

      <PanelButton type="submit" variant="primary" size="form" disabled={pending}>
        {pending ? "Answering" : "Ask"}
      </PanelButton>

      <p
        aria-live="polite"
        className={cn("text-13 text-pretty", over ? "text-unresolved" : "text-dim")}
      >
        {over
          ? `That's ${(text.trim().length - MAX_QUESTION_CHARACTERS).toLocaleString("en-GB")} characters too long for a question.`
          : pending
            ? "Reading the tour. This takes a few seconds."
            : "Answers come from what's on the tour, and say which records they came from. Only a " +
              "tour admin can change it."}
      </p>
    </form>
  );
}
