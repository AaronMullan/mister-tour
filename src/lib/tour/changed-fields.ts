/**
 * Which columns an edit may write (M2-53).
 *
 * **A whole-record form writes only the fields its request names in `changed`.** The day editor's
 * three such forms — the Venue card, a Travel leg, a schedule row — are seeded when the page loads
 * and used to write every column they hold, so saving an address put back whatever `notes` and
 * `capacity` the page had last seen. PR #103's review reproduced that against `saveVenue`: both
 * were written in SQL with the editor open, an address was saved, and both came back NULL under
 * `saved`. An approved Changeset landing while somebody has the Day open is the ordinary case.
 *
 * **The form says what the human touched; nothing here compares values.** Comparing what was posted
 * against what the page was seeded with was the other way to do it and needs the seed kept in step
 * with the boxes, which the three forms hold three different ways. `touched.ts` beside the forms is
 * the half that collects the names.
 *
 * **No `changed` at all names nothing**, so a request that omits it writes no column rather than
 * all of them. That is the direction M2-53's entry asked for: a POST missing `notes` used to clear
 * it, because an absent field read as `null`. The actions refuse that request, and one that names
 * nothing, before anything reaches the database — `nothingToWrite` in the day editor's `actions.ts`.
 *
 * What this does not do is notice two people changing the *same* field — the later save wins and
 * says `saved`. That was chosen over refusing a save against a row that has moved (M2-53).
 */
export function changedOnly<T extends Record<string, unknown>>(
  formData: FormData,
  fields: T,
): Partial<T> {
  const named = formData.get("changed");
  const names = new Set(typeof named === "string" ? named.split(",") : []);

  return Object.fromEntries(
    Object.entries(fields).filter(([name]) => names.has(name)),
  ) as Partial<T>;
}
