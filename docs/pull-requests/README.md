# Pull requests

The record of every pull request merged into this repository before it was published, one file
per PR: its title, merge date and description, then the comments on it in order. Those comments
are where each PR's adversarial review was triaged — every finding fixed, deferred or rejected, in
writing. Commit messages cite these as `PR-N`.

The PRs were opened in a private repository and exported here, so a few things differ from what
GitHub showed:

- The tour's names were replaced with the same fictional ones as the rest of the history.
- Dependabot's PRs are left out, so the numbers have gaps. So are the preview-deployment comments
  Vercel's bot left on each PR.
- `#N` became `PR-N`. Where it named a task in the private issue tracker, it reads
  `private issue N`; those issues are not published.
- Links to private Claude Code sessions were removed.

| PR                  | Merged     | Title                                                                                                 | Comments |
| ------------------- | ---------- | ----------------------------------------------------------------------------------------------------- | -------- |
| [PR-1](PR-001.md)   | 2026-08-20 | M1a-01…05 — RLS data layer                                                                            | 0        |
| [PR-2](PR-002.md)   | 2026-08-21 | M1a-06/07 — Supabase clients and typed schema, plus Prettier and CI                                   | 0        |
| [PR-7](PR-007.md)   | 2026-08-21 | M1a-09 — organization consistency, enforced by composite foreign keys                                 | 0        |
| [PR-8](PR-008.md)   | 2026-08-21 | M1a-10 — native enums for the closed sets                                                             | 0        |
| [PR-9](PR-009.md)   | 2026-08-21 | M1a-08 — seed the real tour (closes M1a)                                                              | 0        |
| [PR-10](PR-010.md)  | 2026-08-21 | Pre-push hook: stand in for the branch protection GitHub won't give us                                | 0        |
| [PR-11](PR-011.md)  | 2026-08-21 | Theatre, not Theater                                                                                  | 0        |
| [PR-12](PR-012.md)  | 2026-08-21 | Give the app its own colours, faces and four parts                                                    | 0        |
| [PR-13](PR-013.md)  | 2026-08-21 | Write down what M1b decided, where it will be read                                                    | 0        |
| [PR-14](PR-014.md)  | 2026-08-21 | Let people sign in, and nobody in who was not asked                                                   | 2        |
| [PR-15](PR-015.md)  | 2026-08-21 | M1c-02 — Account claim by invite                                                                      | 3        |
| [PR-16](PR-016.md)  | 2026-08-21 | M1c-03 — Tour view                                                                                    | 1        |
| [PR-17](PR-017.md)  | 2026-08-21 | AGENTS.md — an intake rule, and the traps nobody had written down                                     | 1        |
| [PR-18](PR-018.md)  | 2026-08-21 | M1c-04 — Day Sheet, and a column that says which Event is the set                                     | 1        |
| [PR-19](PR-019.md)  | 2026-08-22 | M1c-05 + M1c-06 — copy as text, print to paper                                                        | 1        |
| [PR-20](PR-020.md)  | 2026-08-22 | M1c-07 (part 1) — a sign-in link stops being a GET that signs you in                                  | 1        |
| [PR-21](PR-021.md)  | 2026-08-22 | M2-01 — Sources, Changesets, and where a record came from                                             | 2        |
| [PR-22](PR-022.md)  | 2026-08-22 | M1d-01 + M1d-02 — a read cache, and an app you can put on a home screen                               | 1        |
| [PR-23](PR-023.md)  | 2026-08-22 | M1c-07 — the day editor, and a refused write that says so                                             | 1        |
| [PR-24](PR-024.md)  | 2026-08-22 | Put the venue contact in the fixture, and two traps in writing                                        | 1        |
| [PR-25](PR-025.md)  | 2026-08-23 | M1d-03 — deployed to Vercel, and two claims that did not survive it                                   | 0        |
| [PR-26](PR-026.md)  | 2026-08-23 | M1d-04 — the phone walk, and a viewport that took some getting                                        | 1        |
| [PR-27](PR-027.md)  | 2026-08-23 | M1d-04 — DMARC published, the preview caveat given a home, and a precache that cannot work            | 1        |
| [PR-28](PR-028.md)  | 2026-08-23 | M1d-05 — the offline sheet stops offering EDIT, four links get a thumb, the rail starts where you are | 1        |
| [PR-29](PR-029.md)  | 2026-08-23 | M1d-06 — the cache does warm after a sign-in, and it was filing the tour under the wrong key          | 1        |
| [PR-30](PR-030.md)  | 2026-08-23 | Dependabot's dev group — one bump lands, two majors are held with the reason beside them              | 1        |
| [PR-32](PR-032.md)  | 2026-08-23 | M1d-08 — the holds all still hold, and the run found two things the checks were not looking for       | 1        |
| [PR-33](PR-033.md)  | 2026-08-24 | M1d-07 — the crawl now says who it is for, and the door was one route over                            | 2        |
| [PR-34](PR-034.md)  | 2026-08-24 | The M1d-08 re-test, and the JWKS harness stops being a description                                    | 1        |
| [PR-35](PR-035.md)  | 2026-08-24 | M1c-08 — the Share Link, and the notes that were leaving with it                                      | 1        |
| [PR-36](PR-036.md)  | 2026-08-24 | The comment bug gets a shape rule and a grep, not another paragraph of advice                         | 1        |
| [PR-37](PR-037.md)  | 2026-08-24 | M1c-09 — changed since you last read it, and the crawl that had already read it for you               | 1        |
| [PR-39](PR-039.md)  | 2026-08-24 | M1d-08 — the next group was never the problem, and the logs were reachable all along                  | 0        |
| [PR-40](PR-040.md)  | 2026-08-24 | Declare service_role's grants, which were the only ones this repo never wrote down                    | 1        |
| [PR-41](PR-041.md)  | 2026-08-24 | M2-03 — the four records the ADR names, plus the four a Source actually corrects                      | 1        |
| [PR-42](PR-042.md)  | 2026-08-24 | Park the manual Accommodation and Travel editor, because its absence was never a decision             | 1        |
| [PR-43](PR-043.md)  | 2026-08-25 | M2-04 — one grounded call, and the client check M2-03 could only ask for                              | 1        |
| [PR-44](PR-044.md)  | 2026-08-25 | Stop re-pulling a 12-hour token: a gateway key locally, OIDC in a deployment                          | 1        |
| [PR-45](PR-045.md)  | 2026-08-25 | M2-11 — the meter goes on the call, because a call cannot be re-measured                              | 2        |
| [PR-46](PR-046.md)  | 2026-08-25 | M2-05 — the screen where a uuid becomes a sentence somebody can approve                               | 1        |
| [PR-47](PR-047.md)  | 2026-08-25 | Move localDateTime to dates.ts, because being private is why the bug happened twice                   | 4        |
| [PR-48](PR-048.md)  | 2026-08-25 | Two rules out of PR-47: triage does not redesign, and widening makes preconditions live               | 0        |
| [PR-49](PR-049.md)  | 2026-08-25 | M2-06 — the approval becomes a record, in one transaction                                             | 1        |
| [PR-50](PR-050.md)  | 2026-08-25 | M2-07 — a pasted email becomes a proposal, through one function                                       | 1        |
| [PR-51](PR-051.md)  | 2026-08-25 | M2-10 — an extraction eval set, and the model it had to be taken on                                   | 1        |
| [PR-52](PR-052.md)  | 2026-08-25 | M2-12 — cache the half of the prompt that never changes                                               | 1        |
| [PR-53](PR-053.md)  | 2026-08-25 | Three IDs for things that were nobody's: M2-13, M2-14, M2-15                                          | 1        |
| [PR-54](PR-054.md)  | 2026-08-25 | A markdown table in a list item never converges under Prettier                                        | 1        |
| [PR-55](PR-055.md)  | 2026-08-25 | M2-15 — the envelope was wrong and the content was not, so unwrap it                                  | 1        |
| [PR-56](PR-056.md)  | 2026-08-26 | M2-16 — the Day Sheet's four controls have no hover feedback                                          | 1        |
| [PR-57](PR-057.md)  | 2026-08-26 | M2-13 — a calendar date is YYYY-MM-DD, and the screen says so when it is not                          | 1        |
| [PR-58](PR-058.md)  | 2026-08-26 | M2-14 — the majority rule was the blocker, not the run count                                          | 1        |
| [PR-59](PR-059.md)  | 2026-08-26 | M2-02 — private Sources bucket, signed access, per-Source delete                                      | 1        |
| [PR-60](PR-060.md)  | 2026-08-26 | M2-02's entry said the migration had not been pushed, and it had                                      | 0        |
| [PR-61](PR-061.md)  | 2026-08-26 | M2-08 — the ceiling is the model's, not the bucket's                                                  | 1        |
| [PR-62](PR-062.md)  | 2026-08-26 | M2-09 — a PDF is bounded by the request, and the sandbox never covered it                             | 0        |
| [PR-63](PR-063.md)  | 2026-08-26 | Pasting text answered "one at a time" with nothing attached                                           | 0        |
| [PR-64](PR-064.md)  | 2026-08-26 | The Changeset screen grew to its Source's height and had no way off it                                | 0        |
| [PR-65](PR-065.md)  | 2026-08-26 | M2-17 — a description can stop the model and cannot make it start                                     | 1        |
| [PR-66](PR-066.md)  | 2026-08-27 | The backlog had not caught up, and two comments pointed at things it never said                       | 2        |
| [PR-67](PR-067.md)  | 2026-08-27 | M2-24 and M2-25 — the review screen's visibility, and the arm nobody ran                              | 1        |
| [PR-68](PR-068.md)  | 2026-08-27 | M2-28 gains the favicon                                                                               | 0        |
| [PR-69](PR-069.md)  | 2026-08-27 | M2-28 items 2 and 5 — the field order was Postgres's, and the enum guard named one enum by hand       | 1        |
| [PR-70](PR-070.md)  | 2026-08-27 | M2-28 item 1 is parked, and the artboards are the thing worth keeping                                 | 1        |
| [PR-71](PR-071.md)  | 2026-08-27 | M2-28 item 7 — the integer columns and the null, and one of them is not derivable                     | 1        |
| [PR-72](PR-072.md)  | 2026-08-27 | M2-23 — a Tour has somewhere to keep what is true of the whole run                                    | 3        |
| [PR-73](PR-073.md)  | 2026-08-28 | M2-22 and M2-28 items 3 and 4 — a flight can say who is on it, and two screens can say it             | 1        |
| [PR-74](PR-074.md)  | 2026-08-28 | Two backlog entries — the deploy gap, and correcting a Changeset that got the date wrong              | 1        |
| [PR-75](PR-075.md)  | 2026-08-28 | M2-37 — a Day can say where it is, and M2-28 item 6 — the tab is the singer emoji                     | 3        |
| [PR-76](PR-076.md)  | 2026-08-28 | M2-16 — the app has one hover rule, and now it has a convention                                       | 1        |
| [PR-77](PR-077.md)  | 2026-08-28 | M2-41 — the TRAVEL block answers "whose is this" first                                                | 4        |
| [PR-78](PR-078.md)  | 2026-08-28 | M2-44 — the Tour view says whether each Day is ready                                                  | 1        |
| [PR-79](PR-079.md)  | 2026-08-28 | M2-46 — a booking and a flight default to readable by the Tour, not to staff-only                     | 1        |
| [PR-80](PR-080.md)  | 2026-08-28 | M2-47 — the Act's travel is drawn first                                                               | 1        |
| [PR-81](PR-081.md)  | 2026-08-28 | M2-45 — a stay that spans nights shows on every night it covers                                       | 1        |
| [PR-82](PR-082.md)  | 2026-09-02 | M2-49 — a backlog entry for editing a Venue, raised from use                                          | 1        |
| [PR-87](PR-087.md)  | 2026-08-31 | A negative probe case has to be shown to fail against what it forbids                                 | 1        |
| [PR-88](PR-088.md)  | 2026-08-31 | M2-47 is done, so tick it                                                                             | 1        |
| [PR-89](PR-089.md)  | 2026-08-31 | M2-46's sweep is clean, so tick it                                                                    | 1        |
| [PR-90](PR-090.md)  | 2026-09-01 | M2-46: say where the other three of the ten went                                                      | 1        |
| [PR-91](PR-091.md)  | 2026-09-01 | M2-48 — the grounding context says which nights a stay covers                                         | 2        |
| [PR-92](PR-092.md)  | 2026-09-01 | M2-50 — CI discovers the pure probes instead of listing them                                          | 1        |
| [PR-93](PR-093.md)  | 2026-09-03 | M2-51 — the readiness cluster opens and says what is missing                                          | 1        |
| [PR-103](PR-103.md) | 2026-10-01 | M2-49 — the Venue card on the day editor can be typed into                                            | 1        |
| [PR-104](PR-104.md) | 2026-10-01 | M1d-09 — clear two CI gates that went red with no change of ours                                      | 1        |
| [PR-107](PR-107.md) | 2026-12-04 | M2-53 — a whole-record form on the day editor writes only the fields that were changed                | 1        |
| [PR-108](PR-108.md) | 2026-12-04 | M2-55 — a Tour switcher on the Tour view, carried between screens by a cookie                         | 1        |
| [PR-112](PR-112.md) | 2026-12-03 | M1d-10 — a plan for making the repo public without the real tour                                      | 0        |
| [PR-113](PR-113.md) | 2026-12-03 | M1d-11 — a daily keep-alive so the Supabase project is not paused                                     | 1        |
| [PR-114](PR-114.md) | 2026-12-03 | M1d-12 — Next 16.4.6 and zod 4.6.7 for the critical Next advisories that turned Audit red             | 2        |
| [PR-152](PR-152.md) | 2026-12-04 | Move the backlog to GitHub Issues; freeze docs/BACKLOG.md as an archive                               | 0        |
