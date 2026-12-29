import { cookies } from "next/headers";

/**
 * The Tour this browser last chose in the account menu (M2-55; on the Tour view until M3-13).
 *
 * A cookie rather than a `/tour/[id]` route, which was the alternative and was asked: `/chat`,
 * `/people` and `/sources` each open on a Tour of their own choosing, and a route would mean
 * threading the id through every link between them.
 *
 * **The value is a hint and never an authority.** `tourToOpen` in `day-list.ts` looks it up in the
 * Tours each screen has already read under RLS, so an id that is not in that list — a Tour this
 * reader is not on, or anything somebody typed into the cookie — matches nothing and the screen
 * opens where it always did. `npm run probe:tour` has that case.
 */
export const TOUR_COOKIE = "mt-tour";

export async function chosenTourId(): Promise<string | null> {
  return (await cookies()).get(TOUR_COOKIE)?.value ?? null;
}
