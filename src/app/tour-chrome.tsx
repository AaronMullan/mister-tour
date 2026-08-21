import Link from "next/link";

import { cn } from "@/lib/cn";

import { CalendarIcon, ChatIcon, PersonIcon } from "./icons";

/**
 * The frame around the Tour view: the bar at the top and the tabs at the bottom (M1c-03).
 *
 * Kept here beside the screen that uses it rather than promoted to `src/components/`, which holds
 * the design primitives. This is not one yet — `design/Main.dc.html` gives the Day Sheet a
 * different top bar, with the tour's name on the right where this has the account marker, so
 * whether there is one app shell or two is a question M1c-04 will actually be able to answer.
 *
 * Two things on it lead nowhere, and that is the honest state of the app rather than an oversight.
 * PEOPLE and CHAT are screens M1c has not built — CHAT is M2 — and the account marker opens
 * whatever eventually holds "you". They are drawn as the artboard draws them, dim, and rendered as
 * plain text rather than as links or buttons, so nothing claims to be pressable that is not.
 *
 * DAYS is a real link, to itself, and that is not decoration either. A `<nav>` whose every child is
 * a `<span>` is a navigation landmark with nothing in it to operate: somebody arriving by keyboard
 * or screen reader lands in "Sections, navigation" and finds no way out of it, and an
 * `aria-current="page"` on a paragraph claims a relationship that does not exist. One working tab
 * is enough to make the landmark true, and the current tab of a tab bar pointing at the page it is
 * on is what every tab bar does.
 *
 * There is deliberately no sign-out here. `/auth/no-access` has one, because an account with
 * nothing to read needs a way to hand the laptop back. This screen is the opposite case: it is
 * read at a load-in, in a venue with no signal (docs/adr/0004), and a one-tap unlabelled sign-out
 * there is unrecoverable until somebody finds a bar of reception. The account menu that carries it
 * properly is a screen, and it is not this one.
 */

export function TourHeader() {
  return (
    <header className="border-rule bg-panel px-gutter flex items-center justify-between border-b pt-3.5 pb-3">
      <span className="font-label text-blue text-13 tracking-22 font-bold uppercase">
        Mister Tour
      </span>
      <span className="border-rule text-blue flex h-8 w-8 items-center justify-center border">
        <PersonIcon size={16} />
      </span>
    </header>
  );
}

/**
 * `href` is what makes a tab a tab. DAYS has one — itself, which is where a tab bar's current tab
 * always points — so the landmark below holds something operable and `aria-current="page"` is a
 * claim about a link rather than about a paragraph. The other two do not, because the screens do
 * not.
 */
const TABS = [
  { label: "Days", Icon: CalendarIcon, href: "/" },
  { label: "People", Icon: PersonIcon, href: null },
  { label: "Chat", Icon: ChatIcon, href: null },
];

const TAB_LAYOUT = "flex h-14 grow flex-col items-center justify-center gap-0.75";

export function TourNav() {
  return (
    <nav aria-label="Sections" className="border-rule bg-panel mt-auto flex items-stretch border-t">
      {TABS.map(({ label, Icon, href }, index) => {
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
            aria-current="page"
            className={cn(TAB_LAYOUT, divider, "text-blue")}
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
