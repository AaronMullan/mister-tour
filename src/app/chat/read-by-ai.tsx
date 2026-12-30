/**
 * M3-20 (#70). The line under both of `/chat`'s boxes, the Source box an admin gets and the
 * question box a member gets. Both send what is typed to AI Gateway: `readSource` to extraction and
 * `askAboutTour` to `answerQuestion`. Vercel's AI Product Terms §3.4 forbid government-issued
 * identifiers in anything sent there. Nothing in them exempts our own Anthropic key, and a failed
 * call can be retried on Vercel's keys (the fallback M3-16 left on).
 *
 * Redacting before the call cannot reach an image or a PDF, so the reader is told instead. The same
 * line is the advance notice that AI reads it, which §8.3 asks for. It is always shown, a file
 * attached or not, because a file is the likelier carrier.
 *
 * **Not covered here:** the tour's `notes` columns go out as grounding on every call
 * (`src/lib/tour/grounding.ts`), and the editors that write them carry no warning. That gap belongs
 * to M3-21 (#129), which takes extraction out of §3.4's reach altogether.
 *
 * Each box renders at most once on the page, and never both (`src/app/chat/page.tsx`), so one id
 * is enough.
 */
export const READ_BY_AI_ID = "chat-read-by-ai";

export function ReadByAi() {
  return (
    <p id={READ_BY_AI_ID} className="text-dim text-13 text-pretty">
      Read by AI. Leave out passport numbers and other ID numbers, and don&rsquo;t attach ID
      documents.
    </p>
  );
}
