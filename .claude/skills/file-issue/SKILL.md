---
name: file-issue
description: File a new task on AaronMullan/mister-tour and re-triage the roadmap board around it. Use whenever an issue is written here — a new task, a finding deferred out of a PR review's triage, or a private-tracker task re-filed on pickup.
---

# Filing an issue

An issue here is a task with a stable ID, in a milestone, placed on the
[roadmap board](https://github.com/users/AaronMullan/projects/2). Filing one is a re-triage of the
board, not an append (AGENTS.md, "Start here", item 3). Do the steps in order.

## 1. Is it already filed?

```sh
gh issue list --repo AaronMullan/mister-tour --state all --search "<two or three key words>"
```

If an open issue covers it, comment there instead. If a closed one does, say so in the new issue.

## 2. Milestone and ID

The milestone is the one whose work it is (`M2 — Chat ingestion`, `M3 — Go public`; a re-filed
private task goes in a milestone of its own name, created if missing). The ID is the next free
one under that milestone's prefix:

```sh
gh issue list --repo AaronMullan/mister-tour --state all --limit 1000 --json title \
  --jq '[.[].title | capture("^(?<m>M[0-9]+[a-z]?)-(?<n>[0-9]+) ")] | group_by(.m) | map({m: .[0].m, next: ((map(.n|tonumber)|max)+1)})'
```

Two things that query cannot see. The private tracker's highest IDs at publication were M1d-12,
M2-57 and M3-07, so a prefix with no public issue starts above those. And an ID can be claimed
by a branch or PR before its issue exists, so check both for the number you are about to take
(branches are named like `m2-78-flat-proposed`):

```sh
gh pr list --repo AaronMullan/mister-tour --state all --limit 1000 --search "M2-80" --json number,title
git ls-remote --heads origin 'm2-80-*'
```

A re-filed private task keeps its old ID.

## 3. The body

Title: `M2-80 — <what is wrong or what to build, as a sentence>`.

Read two or three recent issues first (`gh issue view <n>`) and match their shape:

- **First line: where it belongs and where it came from.** `Part of **M2 — Chat ingestion**.`,
  then `Found by M2-69 (#37)`, `Deferred from PR #55's review (M2-78).` or `Decided in #28`.
- **The problem**, with every fact about behaviour saying how it was established — the command,
  the run, the count. What was not established is written `UNVERIFIED:`. This is the same rule
  AGENTS.md gives for comments, and an issue is where a later session will take it as true.
- **Dependencies** by ID and number: `Depends on M2-63 (#30).`, `Blocks M2-68.`
- **`## Done when`**, something a reviewer can check: a probe that fails against the mutation,
  an eval case at a stated rate, a screen that shows a stated thing.

**The repository is public.** Fictional names only, as in the seed — no real artist, venue,
person, address, email, phone number or booking reference, and no production data. Scrub
anything pasted from a real Source before it goes in.

```sh
gh issue create --repo AaronMullan/mister-tour --milestone "M2 — Chat ingestion" \
  --title "M2-80 — …" --body-file <file>
```

Add `--label parked` for an idea deliberately not scheduled. A parked issue still goes on the
board, in `6 Later`.

## 4. Re-triage the board

Read the open part of the board in order:

```sh
gh project item-list 2 --owner AaronMullan --format json --limit 200 \
  --jq '[.items[] | select(.status != "Done")] | sort_by(.rank)[] | "\(.rank)\t\(.status)\t\(.track)\t#\(.content.number)\t\(.title)"'
```

Decide the Rank by asking, of the items already there:

- **What does it wait on, and what waits on it?** It goes after everything it depends on and
  before everything that depends on it.
- **Which Track is it?** The Tracks are themes worked top to bottom, so its Rank falls inside its
  Track's range unless it has a reason to jump.
- **Should it overtake?** A bug in shipped work, a cost or privacy problem on production, or a
  claim in AGENTS.md that is now false usually goes to `1 Quick wins` or near the top of its Track.
  A feature idea usually goes at the end of its Track.

**Stop and ask the owner instead of doing it** when the placement would move a whole Track, put
the new issue in `0 In flight` or ahead of an In Progress item in its own Track, or reorder issues
other than by inserting this one. Those are priority decisions, not filing. An In Progress item in
a later Track does not count: #9 sits In Progress in `5 Self-serve demo` while PRs land for it, and
everything filed into an earlier Track ranks ahead of it as a matter of course.

Then insert it: shift every open item at or below the chosen Rank down by one, add the issue,
and set its fields. Look the IDs up rather than copying them, because options are recreated if a
Track is renamed:

```sh
R=<chosen rank>; N=<issue number>; TRACK="<track option name>"
PID=$(gh project view 2 --owner AaronMullan --format json --jq .id)
FIELDS=$(gh project field-list 2 --owner AaronMullan --format json)
RANK_F=$(jq -r '.fields[] | select(.name=="Rank").id' <<<"$FIELDS")
TRACK_F=$(jq -r '.fields[] | select(.name=="Track").id' <<<"$FIELDS")
TRACK_O=$(jq -r --arg t "$TRACK" '.fields[] | select(.name=="Track").options[] | select(.name==$t).id' <<<"$FIELDS")
STATUS_F=$(jq -r '.fields[] | select(.name=="Status").id' <<<"$FIELDS")
TODO_O=$(jq -r '.fields[] | select(.name=="Status").options[] | select(.name=="Todo").id' <<<"$FIELDS")
# Stop here, before anything is shifted, if a lookup came back empty (a misspelt Track, say).
: "${R:?}" "${N:?}" "${PID:?}" "${RANK_F:?}" "${TRACK_F:?}" "${TRACK_O:?}" "${STATUS_F:?}" "${TODO_O:?}"

gh project item-list 2 --owner AaronMullan --format json --limit 200 |
  jq -r --argjson r "$R" '.items[] | select(.status != "Done" and .rank >= $r) | "\(.id) \(.rank)"' |
while read id rank; do
  gh project item-edit --project-id "$PID" --id "$id" --field-id "$RANK_F" --number $((rank + 1)) >/dev/null
done

ITEM=$(gh project item-add 2 --owner AaronMullan --url "https://github.com/AaronMullan/mister-tour/issues/$N" --format json --jq .id)
gh project item-edit --project-id "$PID" --id "$ITEM" --field-id "$RANK_F" --number "$R" >/dev/null
gh project item-edit --project-id "$PID" --id "$ITEM" --field-id "$TRACK_F" --single-select-option-id "$TRACK_O" >/dev/null
gh project item-edit --project-id "$PID" --id "$ITEM" --field-id "$STATUS_F" --single-select-option-id "$TODO_O" >/dev/null
```

Read the board back with the command at the top of this step. The open items' Ranks should be
strictly increasing, with no two the same. Gaps are expected and fine: a closed item stays on the
board as Done and keeps its Rank, so the open Ranks stop starting at 1 as work closes, and closing
the gaps would reorder other issues, which this skill does not do. A Done item sharing a Rank
with an open one is harmless, since work is picked as the lowest Rank whose Status is Todo.

## 5. Say where it went

Comment on the new issue, in one line: its Rank and Track, and why it sits there — for example
"Rank 4, Quick wins: a false sentence in AGENTS.md, ahead of the Chat Thread because agents read
it every session." If it was deferred out of a review, also comment on that PR with the issue
link. AGENTS.md's triage rule needs that link.
