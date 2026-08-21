import { cn } from "@/lib/cn";

/**
 * The amber outline: something on this row is still an open question (M1c-03).
 *
 * The fifth primitive, and it earns its place the way M1b-03 said the missing button sizes would —
 * when a screen needs it. Two artboards already spend this amber on the same job: the Tour view
 * puts it beside a Day nobody has settled, and `design/Changeset.dc.html` puts it under an
 * extraction that cannot be approved until a human picks one. It is a role rather than a hue, and
 * `--color-unresolved` in `globals.css` names it as one.
 *
 * The label is a question — "Venue?", "Destination?" — and it is uppercased in CSS rather than in
 * the string, so it is still a readable word to anything reading the page aloud. The `sr-only`
 * prefix is there because "Destination?" on its own, announced after a row that says "Travel",
 * sounds like a heading rather than a gap.
 */
export function UnresolvedChip({ label, className }: { label: string; className?: string }) {
  return (
    <span
      className={cn(
        "font-label text-unresolved border-unresolved text-11 tracking-14 border px-1.25 uppercase",
        className,
      )}
    >
      <span className="sr-only">Unresolved — </span>
      {label}
    </span>
  );
}
