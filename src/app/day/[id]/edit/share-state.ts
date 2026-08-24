/**
 * What minting or withdrawing a Share Link answers (M1c-08).
 *
 * Its own module for the reason `write-state.ts` is: **every export of a `"use server"` file must
 * be an async function**, so the resting constants cannot live beside the actions. Next rejects the
 * module at runtime with `invalid-use-server-value`, and `next build` compiles it happily — so the
 * first sign is a 500 on the first press. Found that way once already, in M1c-07.
 *
 * `minted` carries the one thing in this app that exists exactly once: the plaintext token.
 * `create_share_link` returns it and the row keeps only a SHA-256, so this string is the link and
 * there is no second chance to read it. The screen says so beside it.
 */
export type MintState =
  | { status: "idle" }
  /*
   * `url` and nothing else. The expiry came back on this too for a draft and was never read — the
   * new link appears in the list below with its own `until 7 Sep`, formatted in the Day's zone like
   * every other one, and a second copy of it beside the URL would be a second chance to disagree.
   */
  | { status: "minted"; url: string }
  | { status: "refused"; message: string }
  | { status: "failed"; message: string };

export const MINT_IDLE: MintState = { status: "idle" };

export type RevokeState =
  | { status: "idle" }
  | { status: "revoked" }
  | { status: "refused"; message: string }
  | { status: "failed"; message: string };

export const REVOKE_IDLE: RevokeState = { status: "idle" };

/**
 * Fourteen days, which is `create_share_link`'s own default (M1a-04), restated so the screen can
 * say it out loud — a tour manager sending a link to a promoter should not have to find out how long
 * it lasts by watching it stop working.
 *
 * **In this module rather than beside the action, and the reason is the rule at the top of this
 * file.** It was written in `share-actions.ts` first and Turbopack refused the whole module: a
 * `"use server"` file whose exports are not all async functions has *no* exports, and the build
 * error names the import rather than the constant. Exactly the trap `write-state.ts` records, walked
 * into anyway.
 *
 * It is a restatement of a SQL default, so the two can drift. They cannot drift *dangerously* —
 * Postgres decides how long the link lives and this only decides a sentence — but a paragraph
 * claiming fourteen days over a link that lasts seven is the kind of comment-shaped defect this repo
 * keeps catching, so: change one, change the other.
 */
export const SHARE_LINK_DAYS = 14;
