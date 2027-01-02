import Link from "next/link";

import type { SupabaseClient } from "@supabase/supabase-js";

import { cn } from "@/lib/cn";
import { sandboxExpiresAt, sandboxTimeLeft } from "@/lib/sandbox/visitor";
import type { Database } from "@/lib/supabase/database.types";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { chosenTourId } from "@/lib/tour/chosen-tour";
import { todayEverywhere } from "@/lib/tour/dates";
import { tourToOpen } from "@/lib/tour/day-list";
import { canAdminTour } from "@/lib/tour/source";

import { AccountMenu, type MenuTour } from "./account-menu";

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
 * The account marker opens the account menu (`account-menu.tsx`, M3-13). Until then it was drawn
 * dim and rendered as plain text, because the menu it would open did not exist; CHAT was the same
 * until M2-07 and PEOPLE until M2-28 item 3, and in all three cases what changed was that the
 * thing behind it got built.
 *
 * Every tab is a real link now, and that was not decoration when only two were. A `<nav>` whose
 * every child is a `<span>` is a navigation landmark with nothing in it to operate: somebody
 * arriving by keyboard or screen reader lands in "Sections, navigation" and finds no way out of it,
 * and an `aria-current="page"` on a paragraph claims a relationship that does not exist. The
 * `href: null` branch below is kept for the next tab that is drawn before it is built.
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
 * **And the account menu's data, read here for the same reason** (M3-13): the signed-in Person's
 * name, the Tours, and whether to offer Sources. The first three reads go together with the
 * Sandbox's; `canAdminTour` needs the Tour's id and is a second round trip. The Tour opened is the
 * one every screen opens — `tourToOpen` over the same query and cookie — so the menu cannot name a
 * different Tour from the page under it. All of it decides what to draw and nothing else: the
 * Server Functions behind the menu check for themselves (`requireSignedInPerson`, and RLS).
 */
export async function TourHeader() {
  const supabase = await createServerSupabaseClient();

  const [expiresAt, tours, account, chosenId] = await Promise.all([
    sandboxExpiresAt(supabase),
    menuTours(supabase),
    accountOf(supabase),
    chosenTourId(),
  ]);

  const current = tourToOpen(tours, chosenId, todayEverywhere(new Date()));
  // `unknown` keeps the link, as `/chat` does: `/sources` answers that state honestly for itself.
  const sources = current !== null && (await canAdminTour(supabase, current.id)) !== "no";

  return (
    <>
      <header className="border-rule bg-panel px-gutter flex items-center justify-between border-b pt-3.5 pb-3">
        <span className="font-label text-blue text-13 tracking-22 font-bold uppercase">
          Mister Tour
        </span>
        <AccountMenu
          key={current?.id ?? "none"}
          name={account.name}
          current={current}
          others={tours.filter((tour) => tour.id !== current?.id)}
          sources={sources}
          // The claim as well as the row: `sandboxExpiresAt` answers null when its read fails, which
          // is a missing strip there and here would offer a visitor the sign-out that loses their
          // Sandbox for good (PR #126's review). Either one is enough to withhold it.
          sandbox={account.anonymous || expiresAt !== null}
        />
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
 * The Tours, in the Tour view's order — `chooseCurrentTour` reads it. A failed read is an empty
 * list, which draws a menu with no Tour section rather than a header that throws.
 */
async function menuTours(supabase: SupabaseClient<Database>): Promise<MenuTour[]> {
  const { data, error } = await supabase
    .from("tour")
    .select("id, name, kind, starts_on, ends_on, act(name)")
    .is("archived_at", null)
    .order("starts_on", { ascending: true, nullsFirst: false })
    .order("id");

  if (error) {
    console.error("[account] could not read the tours", error.code, error.message);
    return [];
  }

  return data;
}

/**
 * Whether the session is anonymous, and the name of the oldest Person on the account — the one
 * `findClaimedPersonId` resolves to.
 */
async function accountOf(
  supabase: SupabaseClient<Database>,
): Promise<{ anonymous: boolean; name: string | null }> {
  const { data: auth } = await supabase.auth.getClaims();
  const anonymous = auth?.claims?.is_anonymous === true;
  const sub = auth?.claims?.sub;
  if (!sub) return { anonymous, name: null };

  const { data, error } = await supabase
    .from("person")
    .select("full_name")
    .eq("auth_user_id", sub)
    .order("created_at")
    .order("id")
    .limit(1)
    .maybeSingle();

  if (error) {
    console.error("[account] could not read the person", error.code, error.message);
    return { anonymous, name: null };
  }

  return { anonymous, name: data?.full_name ?? null };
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
