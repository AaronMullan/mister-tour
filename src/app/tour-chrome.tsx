import Link from "next/link";

import { cn } from "@/lib/cn";
import { sandboxExpiresAt, sandboxTimeLeft } from "@/lib/sandbox/visitor";
import { createServerSupabaseClient } from "@/lib/supabase/server";

import { CalendarIcon, ChatIcon, PersonIcon } from "./icons";

/**
 * The frame around the Tour view: the bar at the top and the tabs at the bottom (M1c-03).
 *
 * Kept here rather than promoted to `src/components/`, which holds the design primitives. This is
 * not one — `design/Main.dc.html` gives the Day Sheet a different top bar, with the tour's name on
 * the right where this has the account marker, so whether there is one app shell or two is a
 * question M1c-04 will actually be able to answer. M2-07 gave it a second caller (`/chat`), which
 * weakens the "beside the screen that uses it" half of that argument and none of the rest: two
 * screens sharing a frame is what a frame is, and the open question is still whether the Day Sheet
 * joins them.
 *
 * One thing on it leads nowhere, and that is the honest state of the app rather than an oversight.
 * The account marker opens whatever eventually holds "you". It is drawn as the artboard draws it,
 * dim, and rendered as plain text rather than as a link or a button, so nothing claims to be
 * pressable that is not. CHAT was the same until M2-07 and PEOPLE until M2-28 item 3, and in both
 * cases what changed was that the screen behind it got built.
 *
 * Every tab is a real link now, and that was not decoration when only two were. A `<nav>` whose
 * every child is a `<span>` is a navigation landmark with nothing in it to operate: somebody
 * arriving by keyboard or screen reader lands in "Sections, navigation" and finds no way out of it,
 * and an `aria-current="page"` on a paragraph claims a relationship that does not exist. The
 * `href: null` branch below is kept for the next tab that is drawn before it is built.
 *
 * There is deliberately no sign-out here. `/auth/no-access` has one, because an account with
 * nothing to read needs a way to hand the laptop back. This screen is the opposite case: it is
 * read at a load-in, in a venue with no signal (docs/adr/0004), and a one-tap unlabelled sign-out
 * there is unrecoverable until somebody finds a bar of reception. The account menu that carries it
 * properly is a screen, and it is not this one.
 */

/**
 * The top bar, and in a Sandbox the line under it that says so (M3-09).
 *
 * A visitor is reading a copy that will be deleted, and the start screen said when; this is where
 * they can still see it once they are inside. It is asked for here, once, rather than threaded
 * through every page that draws the header. The cost is one small read per render for everybody
 * (`sandboxExpiresAt`, which answers a real account with no row), and it is a round trip AFTER the
 * page's own: a page awaits its reads before it returns the JSX this sits in (read, not measured).
 * The offline worker's stored copy of a page carries the strip as it was when stored.
 *
 * Still no sign-out, for the reason above and one more: a visitor who signs out cannot get back to
 * their Sandbox, because the anonymous account is the only key to it. Closing the tab leaves it to
 * expire, which is the ending the start screen describes.
 */
export async function TourHeader() {
  const expiresAt = await sandboxExpiresAt(await createServerSupabaseClient());

  return (
    <>
      <header className="border-rule bg-panel px-gutter flex items-center justify-between border-b pt-3.5 pb-3">
        <span className="font-label text-blue text-13 tracking-22 font-bold uppercase">
          Mister Tour
        </span>
        <span className="border-rule text-blue flex h-8 w-8 items-center justify-center border">
          <PersonIcon size={16} />
        </span>
      </header>
      {expiresAt && (
        <p className="border-rule-soft bg-card px-gutter text-dim text-13 border-b py-2 text-pretty">
          <span className="font-label text-blue tracking-20 font-semibold uppercase">Demo</span>
          {" · "}
          Your own copy, {sandboxTimeLeft(expiresAt, new Date())}. Then it is deleted, with
          everything you pasted.
        </p>
      )}
    </>
  );
}

/**
 * `href` is what makes a tab a tab, and `id` is what lets a screen say which one it is.
 *
 * **`aria-current="page"` is on the current tab only**, which it was not before M2-07 — with one
 * link in the bar the two were the same thing, and with two they are not. A tab bar whose every
 * link claims to be the page you are on tells anyone reading by ear that they are in two places.
 */
const TABS = [
  { id: "days", label: "Days", Icon: CalendarIcon, href: "/" },
  { id: "people", label: "People", Icon: PersonIcon, href: "/people" },
  { id: "chat", label: "Thread", Icon: ChatIcon, href: "/chat" },
] as const;

export type TourTab = (typeof TABS)[number]["id"];

const TAB_LAYOUT = "flex h-14 grow flex-col items-center justify-center gap-0.75";

/**
 * Two props for the Day Sheet, the one caller that is inside a tab rather than on it (M3-13).
 *
 * **`within`**: the Day Sheet belongs to DAYS without being the page DAYS links to, so the tab is
 * marked current as `aria-current="true"` (the current item of a set) rather than `"page"`, which
 * would announce the reader as being on `/` when they are on a Day.
 *
 * **`spacer`**: the bar is pushed to the foot of a short screen by `mt-auto`. The Day Sheet already
 * has an `mt-auto` above it, on its sticky action bar, and two auto margins in one flex column
 * share the free space between them — which would open a gap between that bar and this one. So
 * there the action bar does the pushing and this bar follows it. Chosen from a table rather than
 * overridden from outside, because `cn` does not merge conflicting classes.
 */
const NAV_SPACER = { true: "mt-auto", false: "" } as const;

export function TourNav({
  current,
  within = false,
  spacer = true,
}: {
  current: TourTab;
  within?: boolean;
  spacer?: boolean;
}) {
  return (
    <nav
      aria-label="Sections"
      className={cn("border-rule bg-panel flex items-stretch border-t", NAV_SPACER[`${spacer}`])}
    >
      {TABS.map(({ id, label, Icon, href }, index) => {
        const divider = index < TABS.length - 1 && "border-rule-soft border-r";
        const contents = (
          <>
            <Icon size={18} />
            <span className="font-label text-11 tracking-14 uppercase">{label}</span>
          </>
        );

        return href ? (
          <Link
            key={label}
            href={href}
            aria-current={id === current ? (within ? "true" : "page") : undefined}
            className={cn(TAB_LAYOUT, divider, id === current ? "text-blue" : "text-ink-soft")}
          >
            {contents}
          </Link>
        ) : (
          <span key={label} className={cn(TAB_LAYOUT, divider, "text-dim")}>
            {contents}
          </span>
        );
      })}
    </nav>
  );
}
