import Link from "next/link";

/**
 * A Changeset that is not here (M2-05).
 *
 * The same three cases the Day Sheet's 404 covers and deliberately does not tell apart: one that
 * never existed, one on somebody else's Tour, and one on a Tour this reader has been taken off.
 * `changeset_select_admin` resolves to a Tour admin check and answers all three with zero rows —
 * and a distinguishable 403 on a real id would tell anyone with a URL bar which Changesets exist,
 * which is the question M1c-08 spent a migration making unaskable.
 *
 * A Source is admin-only in full, so this is narrower than the Day 404 in one way worth naming: a
 * crew member on this very Tour lands here too. The copy says "not yours to review" rather than
 * "not on your tour" for that reason.
 */
export default function ChangesetNotFound() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col">
      <div className="px-gutter flex flex-1 flex-col justify-center gap-5 py-12">
        <h1 className="font-label text-34 tracking-4 font-bold uppercase">Changes not found</h1>
        <p className="text-dim text-15 text-pretty">
          There are no proposed changes here to read. Either the link is wrong, or it points at a
          changeset on a tour that is not yours to review.
        </p>
        <p>
          <Link href="/" className="font-label text-13 tracking-16 touch-target uppercase">
            Back to the tour
          </Link>
        </p>
      </div>
    </main>
  );
}
