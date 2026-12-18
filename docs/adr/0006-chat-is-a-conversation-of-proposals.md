# /chat is a conversation of proposals, revised by re-extraction and approved by exception

Supersedes ADR 0003 in part: its single model call per Source, its item-by-item approval, and its
deferral of confidence-gating, which the must-look list below partly is. Its grounding, its
"nothing is written without approval" and its traceability to a Source all stand.
Decided in M2-61 (#28).

**Amended in part by [ADR 0008](./0008-the-model-sorts-a-typed-message-and-asks-when-unsure.md)**
(M2-63): "a reply is a Correction" and "it is a typed instruction" below no longer hold as written: a typed message is sorted by a model into a question, a new Source or a Correction. Which card a Correction revises is still the reader's choice, and a revision keeps the version it replaced.

`/chat` becomes a Thread: one per Person per Tour, kept as long as the Tour. Anything that starts a
proposal — a pasted email, a dropped image or PDF, or a typed instruction such as "push the set to
9:15" — is a Source, and its Changeset appears in the Thread as a card that opens the structured
review. The reader revises a pending Changeset by replying. A reply is a Correction, and it
revises the most recent pending card unless the reader picks another; the model never guesses which
one is meant. A revision is **one fresh extraction** from the original Source, every Correction so
far and the Tour's current records. Its result replaces the pending proposal, and the reader is
shown what changed. The model proposes its best reading and flags what it is unsure of; it does not
hold a proposal back to ask a question first. A reply to an approved card does not reopen that card.
It is a typed instruction, so it starts a new Source and a new card. The set is approved in one
action. The items that need an explicit look first are a fixed list in code — times, dates,
confirmation and flight numbers, any edit to an existing record — plus whatever the model flagged.
The model can add to that list and cannot take away from it, each of those items is shown beside
the Source text it came from, and any single item can still be rejected. Questions about the tour
("what time is soundcheck on the 4th?") may be asked in the same Thread by anyone on the Tour,
answered read-only — enforced by the code path, not the prompt — and every answer names the record it
came from. Proposing and correcting stay admin-only, as Sources are. Every model call a Person
makes, of any kind, counts against one per-Person daily cap.

## Why

The owner's starting point was that people will expect to go back and forth with a box that looks
like chat. Research gathered on 2026-12-08 supports that, and shaped how:

- **People correct by replying.** NN/g's diary study (Nov 2023, 425 conversations) found a median
  of three turns. People who start vague narrow it down by replying, often only finding out what
  mattered after a bad answer.
- **A model gets worse as a task spreads over turns.** Laban et al., "LLMs Get Lost in Multi-Turn
  Conversation" (May 2025): the same task scored 39% lower spread over turns than given at once,
  mostly from the model holding onto assumptions it made early. The users in that study were
  simulated by a model. This is why a reply re-runs one grounded extraction rather than growing a
  conversation the model has to keep track of.
- **People approve almost everything they are shown.** Anthropic reported Claude Code users
  accepting 93% of permission prompts (2026-03-25). In a randomized study of 2,784 people, Beck et
  al. (Sept 2025) found that requiring a correction for each flagged AI error made participants
  more likely to accept the wrong ones. Approving every item one at a time is the review that turns
  into rubber-stamping. An hour-off set time is the plausible error that gets waved through, so the
  attention goes to the fields where that error lives.
- **Asking first costs effort and buys little.** A Berkeley MIMS study (2026, n=30) found that a
  clarifying question asked after generating did as well as one asked before, and better on text
  tasks.
- **A visible citation raises trust whether or not anyone checks it.** Ding et al., "Citations and
  Trust in LLM Generated Responses" (arXiv 2501.01303): trust rose with citations even when they were
  random, and fell when participants checked them — read from the abstract on 2026-12-08. So review
  shows the Source text beside each value, not a link to it.

Laban et al. (arXiv 2505.06120) and Ding et al. were checked against their abstracts. The other
figures come from two research passes on 2026-12-08 and were not re-read here: NN/g at
nngroup.com/articles/AI-conversation-types, Anthropic at anthropic.com/engineering/claude-code-auto-mode,
Beck et al. at arXiv 2509.08514 (abstract only, no effect sizes), and the Berkeley study at
ischool.berkeley.edu/programs/mims/projects/2026.

## Considered Options

**Approve each change inside the chat itself, with no separate review screen.** This puts nine
approvals into a scroll. Long threads are where NN/g saw people lose their place, and a structured
table is, in our judgment and not by measurement, the better review on a phone.

**A drop zone and review screen with a reply box but no Thread.** This offers half a conversation:
someone replies with no history above the box.

**Send the model the whole conversation on every turn.** This is the multi-turn degradation above.
It also leaves "why is it the second hotel?" unanswerable. With re-extraction, the answer is a
Correction the reader wrote.

**Apply straight away with undo.** TripIt does this, and it works because a traveller is looking at
their own trip. A crew acts on a Day Sheet without checking it, and Cursor's users objected loudly
(May 2026) when review moved to after the changes were applied. This is ADR 0003's rejection, kept
for its original reason.

**Wait for #27 (generalize beyond touring).** Rejected because nothing here is specific to touring.

## Not decided here

Each is settled by the task that builds it, and recorded on its issue. How a typed message becomes a question, a new Source or a Correction (M2-63, settled by ADR 0008: a model sorts it and asks when unsure). What a Correction does
to items the reader has already rejected, how an item is matched across two extractions, whether a
second admin may correct a pending Changeset from their own Thread, and what a reply to a rejected
card does (M2-64). Whether names, phone numbers, addresses, room numbers and Assignments join the
must-look list or are an accepted risk (M2-65).

## Consequences

A Source can now have several model calls. A Changeset is rewritten while pending, and records
trace to the Source and to the Corrections that shaped them. A deleted Correction does not unwrite
an approved Changeset; the records keep a note that it was deleted. The per-Person cap is the
mechanism #9 (self-serve demo) bounds visitor spend with, rather than a second one. It makes
`model_call` something a decision reads, which `20260824230000_model_call.sql` says is the moment
its session-client insert policy becomes wrong: the row needs a Person, more purposes than
`extraction`, and a write path a non-admin can reach and nobody can forge (M2-66). Questions are
the first model call a non-admin can make, and that waits on proving that the grounding read as a
crew member is limited by RLS to what they can already see. Extraction has only ever run as an
admin.
