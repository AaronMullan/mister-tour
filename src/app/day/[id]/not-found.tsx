import Link from "next/link";

/**
 * A Day that is not here (M1c-04).
 *
 * "Not here" covers three things the app deliberately cannot tell apart: a Day that never existed,
 * a Day on somebody else's Tour, and a Day on a Tour this reader has been taken off. RLS answers
 * all three with zero rows, so all three land here — and that is the answer rather than a missing
 * distinction. A 403 on a real id beside a 404 on an invented one tells anyone with a URL bar
 * which Days exist, which is exactly the question a Share Link recipient should not be able to ask
 * (M1c-08).
 *
 * So the copy names both live possibilities and does not guess between them.
 */
export default function DayNotFound() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col">
      <div className="px-gutter flex flex-1 flex-col justify-center gap-5 py-12">
        <h1 className="font-label text-34 tracking-4 font-bold uppercase">Day not found</h1>
        <p className="text-dim text-15 text-pretty">
          There is no day here to read. Either the link is wrong, or it points at a day on a tour
          you are not on.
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
