---
status: accepted
---

# The model sorts a typed message, and asks when it is unsure

Amends ADR 0006 in part. 0006 says "a reply is a Correction" and that a reply to an approved card "is a typed instruction"; under this ADR both are sorted, and either may turn out to be a question. 0006's "the model never guesses which one is meant" is about _which card_ a Correction revises, and it stands. So does 0006's "its result replaces the pending proposal", with the previous version now kept (below). Decided in M2-63 (#30), which 0006 left the question to.

When a tour admin types into the Thread, the message is one of three things: a question about the
tour, a new Source (a typed instruction), or a Correction to a pending Changeset. **A model call
sorts it.** It runs only where there is a real choice: a dropped file is always a new Source, a
message from somebody who is not a tour admin is always a question, and with no Changeset pending
there is nothing to correct. **When the sorter is unsure, the app asks before any extraction, Correction or answer runs**: it puts a clarifying question in the Thread naming the readings it is choosing between, answerable by a button or in words, so the reader can tap, type or dictate. A typed answer is matched only against the readings offered, and one that still does not match is asked about again rather than guessed. An answer can also carry the content — "no, change it to the Marriott" both picks the reading and is the Correction. **When it is sure, it acts, and
says how it read the message** ("Answering…", "Drafting a proposal…", "Revising the Portland
advance…"), with a way to switch the reading or stop. **Which card a Correction revises is not the
model's call**: the card is named above the input, as #30 says, and the sorter only decides
whether the message corrects that card; a message that reads as aimed at a different card is
asked about, not redirected. The Changeset as it stood before a Correction is kept, so a
Correction that was a misreading can be undone in one step. Some messages are asked about
whatever the sorter's confidence, starting with a message ending in a question mark while a card is
pending. The sorter is a model call like any other and counts against the per-Person daily cap.

## Why

The owner's starting point (2026-12-17) was that the box is a chat, so it can read what was meant
and ask when it cannot — rather than making the reader pick a mode before every message. 0006's
"never guesses" was a recommendation made in the M2-61 grilling session to avoid a quiet wrong
guess about _which card_ a reply meant. No research was behind it, and PR #36's review then
stretched it to cover _which kind_ of message, which nobody had decided. Two research passes on
2026-12-17 found:

- **Sorting into a few kinds is the easy case, and still not perfect.** On synthetic multi-turn
  dialogues choosing among six tools, GPT-4o scored 99% and GPT-4o-mini 93% (arXiv 2603.01423, read
  from its results table; the paper's own n figures disagree). OpenAI's canvas, trained for the two-way decision of whether to open a canvas or answer in chat, got it right 83% of the time on writing and 94% on code, on internal evals of undisclosed size. For code it was deliberately biased against opening one "to avoid disrupting our power users"; for writing OpenAI prioritised correct triggers instead (openai.com/index/introducing-canvas, read).
- **Models are bad at noticing ambiguity, and at telling which earlier thing a follow-up means.**
  CLAMBER (ACL 2024, arXiv 2405.12063, abstract) found LLMs of "limited practical utility" at
  identifying ambiguous queries, with prompting adding little and sometimes overconfidence. On
  referential ambiguity across turns, models "commit to a single interpretation" rather than ask
  (arXiv 2509.16107, abstract). This is why the card stays the reader's choice, and why some
  messages are asked about whatever the sorter thinks.
- **Products guess openly where a guess is cheap and attach a follow-up explicitly where it must
  change one earlier result.** Warp labels input "(autodetected)" before it runs and ⌘I switches it,
  though it ships detection off by default without saying why (docs.warp.dev/terminal/input/universal-input, read). Canvas edits
  precisely only when the user selects the text. Excel Copilot, GitHub Copilot and Cursor make the
  user pick a mode, and Cursor's forum is full of people who forgot which one they were in, so a
  picker moves mode errors rather than removing them (forum reports, read through search summaries).
- **Asking when unsure is the old answer.** Horvitz's mixed-initiative principles (CHI '99, read):
  use dialog to resolve key uncertainties, make a poor guess cheap, and prefer doing less when
  unsure — with one threshold below which a system asks and another above which it acts. Studies of
  cockpit automation put the surprises where a system changes its own mode from the operator's
  input and does not show it (Sarter and Woods; read through summaries only).

The costs here are lopsided, which is what the asking is placed around. A question read as a new
Source costs a paid extraction and a proposal the reader can throw away. A new Source
read as a question costs a read-only answer. A message read as a Correction rewrites a pending
Changeset, which is the expensive one — so it is the one the card chip, the forced question cases
and the kept previous version all guard.

**This does not contradict 0006's "the model does not hold a proposal back to ask a question
first".** That sentence is about what a proposal _says_ ("which Thursday?"), where a complete best
guess to correct did as well as asking first. The clarifying question is about what the reader _meant to do_, asked before any extraction, Correction or answer runs.

**UNVERIFIED: how well the sorter does on this app's messages.** Nothing found measures this case.
Labelled cases in `npm run probe:eval` — clear messages that must not be asked about, ambiguous ones
that must, and typed answers to the question — are what will say, and the sorter does not ship
before they pass.

## Considered Options

**A mode picker above the input (Ask, Add, Correct), reset after each message.** Predictable and
costs no model call. Rejected because every question, or every paste, then costs a tap on a box that
looks like chat, and because a picker's errors are forgetting which mode is on.

**Corrections only by an explicit Reply on a card, with the model choosing between question and new
Source.** What the product survey leaned towards, since a Correction is never inferred. Rejected
because a reply that names its change ("no, the 4th") would then need a tap first, which is the
friction 0006 was written to remove; the card chip and the kept previous version cover the risk it
avoids.

**Answers to the question by buttons only.** Proposed so the answer could not itself be misread.
Rejected because a reply matched against two or three offered readings is a far easier read than an
opening message, and because words carry more than a tap.

## Consequences

- **A typed admin message costs one call more than it would have**, the sorter's, before any
  extraction or answer — a question and an instruction need telling apart even with no card pending.
  Matching a typed answer to a clarifying question is a call too.
- **The meter has no purpose for it.** `model_call_purpose` is `extraction | correction | question`,
  and `begin_model_call` refuses an extraction or Correction with no Source, which a sorter call runs
  before. So the sorter needs a purpose of its own, which is a migration. Settled in M2-81 (#84): `sort`,
  admin-only (`20261221120000_model_call_sort.sql` and the file after it).
- **The per-Person cap of 30 a day was set when one message was one call**
  (`20261216120001_model_call_cap.sql`). With the sorter an instruction is at least two, so the same
  cap buys roughly half as many. Whether the sorter counts, or the cap moves, is the sorter task's to
  settle, along with how many times a clarifying question is asked again before it stops. Settled in
  M2-81 (#84): the sorter counts, and the cap moves to 60 with M2-64 (#31), when sorts start (owner,
  2026-12-17). A clarifying question
  takes two typed answers, then only its buttons (`TYPED_ANSWERS_PER_QUESTION` in
  `src/lib/tour/sort.ts`).
- **A message from somebody who is not a tour admin is not sorted, but an instruction from one still
  needs recognising**, because M2-68 (#35) answers "only a tour admin can change the tour" to it. That
  falls to the read-only answer call, not to the sorter.
- **A Changeset keeps its version from before each Correction**, so a misread Correction can be
  undone. M2-64 (#31) is written as replacing the pending proposal and has to keep the previous one
  instead, including what the reader had decided on each item.
