"use client";

import { useActionState } from "react";

import { Unsaved } from "@/components/save-state";

import type { AdminShareLink, ShareLinkState } from "@/lib/tour/share-admin";

import { mintShareLink, revokeShareLink } from "./share-actions";
import { MINT_IDLE, REVOKE_IDLE, SHARE_LINK_DAYS } from "./share-state";
import { useUnsaved } from "./unsaved";

/**
 * The admin's Share Link block in the day editor (M1c-08).
 *
 * **No artboard draws this** — `design/ShareLink.dc.html` is the holder's screen — so it is built in
 * the shape of the editor's own cards rather than invented: a labelled rule, a card, and the
 * refused/failed distinction the rest of this route already makes. `src/lib/tour/share-admin.ts`
 * records why it lives on this route at all.
 *
 * **The minted URL is shown once and cannot be shown again.** `create_share_link` returns the
 * plaintext token exactly once and the row keeps only a SHA-256 of it, so there is no "show link"
 * button that could ever work — a lost link is replaced, not recovered. That is the one thing on this
 * screen a tour manager has to understand before they navigate away, so it is said beside the URL
 * rather than in a tooltip.
 *
 * The URL is rendered as selectable text rather than behind a copy button, and that is a deliberate
 * difference from `SheetActions`. `navigator.clipboard` needs a secure context and does not have one
 * on the `http://192.168.x.x:3000` a phone reaches this app on over venue wifi — M1c-05 hit that and
 * grew a third state for it. A copy button that cannot copy the one string in the app that cannot be
 * recovered is the worst possible place for that failure, so the string is simply there to select.
 */
export function ShareLinks({ dayId, links }: { dayId: string; links: AdminShareLink[] }) {
  const [minted, mintAction, minting] = useActionState(mintShareLink, MINT_IDLE);
  const {
    form: trackForm,
    dirty,
    onChange: trackChange,
    onSubmit: trackSubmit,
  } = useUnsaved(minted, minted.status === "minted", true);

  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2.5">
        <h2 className="font-label text-dim text-12 tracking-20 font-semibold uppercase">
          Share link
        </h2>
        <span className="bg-rule h-px flex-1" />
      </div>

      <div className="bg-card border-rule-soft flex flex-col gap-3.5 border px-4 py-3.5">
        <p className="text-dim text-14 text-pretty">
          This day for someone with no account, for {SHARE_LINK_DAYS} days. Never the hotel or
          travel.
        </p>

        <form
          ref={trackForm}
          onSubmit={trackSubmit}
          action={mintAction}
          onChange={trackChange}
          className="flex flex-wrap items-center gap-2.5"
        >
          <input type="hidden" name="dayId" value={dayId} />
          {/*
            The label is the admin's own note about who this one went to, and it is optional because
            the first thing anybody does is press the button. It is never shown to the holder — a
            promoter opening the link does not read "sent to Rialto box office".
          */}
          <label htmlFor="share-label" className="sr-only">
            Who this link is for
          </label>
          <input
            id="share-label"
            name="label"
            type="text"
            placeholder="Who is it for? (optional)"
            /*
              The same 200 the action enforces. Without it an over-long label was accepted by the
              form, dropped on the floor by `text()`, and the link was created with no label and no
              indication why — a review caught it. The attribute is the honest half: it stops the
              typing rather than explaining the loss afterwards. The action still bounds it, because
              a Server Function is a public endpoint and an attribute is not a check.
            */
            maxLength={200}
            className="bg-ground border-rule focus:border-blue text-ink text-14 placeholder:text-faint h-9 min-w-0 flex-1 border px-3"
          />
          <button
            type="submit"
            disabled={minting}
            className="font-label border-rule text-blue text-12 tracking-16 h-9 cursor-pointer border px-3 font-medium uppercase"
          >
            {minting ? "Creating" : "Create link"}
          </button>
          {dirty && <Unsaved />}
        </form>

        {minted.status === "minted" && <MintedLink url={minted.url} />}
        {(minted.status === "refused" || minted.status === "failed") && (
          <p
            role="alert"
            className={
              minted.status === "refused"
                ? "text-unresolved text-13 text-pretty"
                : "text-ink-soft text-13 text-pretty"
            }
          >
            {minted.message}
          </p>
        )}

        {links.length > 0 && (
          <ul className="border-rule-soft flex flex-col gap-2.5 border-t pt-3">
            {links.map((link) => (
              <li key={link.id}>
                <LinkRow dayId={dayId} link={link} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/**
 * The one showing of a link, in the mono face every reference code in this app is set in.
 *
 * `select-all` so a tap selects the whole token rather than a word of it, which is the difference
 * between this working and not working on the phone it will be sent from.
 */
function MintedLink({ url }: { url: string }) {
  return (
    <div className="bg-band-confirmed border-green flex flex-col gap-1.5 border px-3 py-2.5">
      <p className="font-label text-green text-12 tracking-16 font-semibold uppercase">
        Copy it now — it is not shown again
      </p>
      <code className="text-ink text-13 font-mono break-all select-all">{url}</code>
    </div>
  );
}

/**
 * `live` is blue because it is structure and selection; the two dead states are `dim`, because they
 * are the absence of something rather than a warning — none of the three palette roles is a warning
 * and inventing a fourth hue for a list row would be the first crack in a closed system (M1b).
 */
const STATE_LABEL: Record<ShareLinkState, string> = {
  live: "Live",
  revoked: "Withdrawn",
  expired: "Expired",
};

const STATE_CLASS: Record<ShareLinkState, string> = {
  live: "text-blue",
  revoked: "text-dim",
  expired: "text-dim",
};

function LinkRow({ dayId, link }: { dayId: string; link: AdminShareLink }) {
  const [state, revokeAction, revoking] = useActionState(revokeShareLink, REVOKE_IDLE);

  return (
    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
      <span
        className={`font-label text-12 tracking-16 w-19.5 shrink-0 font-semibold uppercase ${STATE_CLASS[link.state]}`}
      >
        {STATE_LABEL[link.state]}
      </span>

      <span className="text-ink-soft text-14 min-w-0 text-pretty">{link.label ?? "No label"}</span>

      {/*
        `<time>` with the machine-readable instant in `dateTime` and a label that was formatted on
        the server, in the Day's zone — see `AdminShareLink`. This used to format here with
        `toLocaleDateString`, under a comment saying the browser rendered it, which is false for the
        first paint of a client component and produced a hydration mismatch on Vercel (UTC) for any
        link expiring near midnight. It also disagreed by a day with the same link's own sheet.
      */}
      <time dateTime={link.expires_at} className="text-dim text-12 font-mono">
        {link.state === "revoked" ? "withdrawn" : link.expires ? `until ${link.expires}` : "—"}
      </time>

      {link.state === "live" && (
        <form action={revokeAction}>
          <input type="hidden" name="dayId" value={dayId} />
          <input type="hidden" name="linkId" value={link.id} />
          <button
            type="submit"
            disabled={revoking}
            className="font-label text-dim text-12 tracking-16 h-touch cursor-pointer font-medium uppercase underline"
          >
            {revoking ? "Withdrawing" : "Withdraw"}
          </button>
        </form>
      )}

      {(state.status === "refused" || state.status === "failed") && (
        <p role="alert" className="text-unresolved text-13 w-full text-pretty">
          {state.message}
        </p>
      )}
    </div>
  );
}
