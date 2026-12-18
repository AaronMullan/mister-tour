---
status: accepted
---

# The model sorts a typed message, and asks when it is unsure

Amends ADR 0006 in part: its sentence "the model never guesses which one is meant" is replaced by
what follows. Everything else in 0006 stands, including that a reply revises the most recent pending
card unless the reader picks another. Decided in M2-63 (#30), which 0006 left the question to.

When a tour admin types into the Thread, the message is one of three things: a question about the
tour, a new Source (a typed instruction), or a Correction to a pending Changeset. **A model call
sorts it.** It runs only where there is a real choice: a dropped file is always a new Source, a
message from somebody who is not a tour admin is always a question, and with no Changeset pending
there is nothing to correct. **When the sorter is unsure, the app asks before spending anything**:
it puts a question in the Thread naming the readings it is choosing between, offered both as
buttons and as an ordinary reply, so the reader can tap, type or dictate the answer. A reply to
that question is matched only against the readings it offered, and one that still does not match
gets the question again rather than a guess. A reply can also carry the content — "no, change it to
the Marriott" both answers the question and is the Correction. **When it is sure, it acts, and
says how it read the message** ("Answering…", "Drafting a proposal…", "Revising the Portland
advance…"), with a way to switch the reading or stop. **Which card a Correction revises is not the
model's call**: the card is named above the input, as 0006 says, and the sorter only decides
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
  from its results table; the paper's own n figures disagree). OpenAI's canvas, trained for a
  two-way "edit or reply" decision, triggered correctly 83% of the time on writing and 94% on code,
  on internal evals of undisclosed size, and was deliberately biased towards replying "to avoid
  disrupting our power users" (openai.com/index/introducing-canvas, read).
- **Models are bad at noticing ambiguity, and at telling which earlier thing a follow-up means.**
  CLAMBER (ACL 2024, arXiv 2405.12063, abstract) found LLMs of "limited practical utility" at
  identifying ambiguous queries, with prompting adding little and sometimes overconfidence. On
  referential ambiguity across turns, models "commit to a single interpretation" rather than ask
  (arXiv 2509.16107, abstract). This is why the card stays the reader's choice, and why some
  messages are asked about whatever the sorter thinks.
- **Products guess openly where a guess is cheap and attach a follow-up explicitly where it must
  change one earlier result.** Warp labels input "(autodetected)" before it runs and ⌘I switches it,
  though it ships detection off by default without saying why (docs.warp.dev, read). Canvas edits
  precisely only when the user selects the text. Excel Copilot, GitHub Copilot and Cursor make the
  user pick a mode, and Cursor's forum is full of people who forgot which one they were in, so a
  picker moves mode errors rather than removing them (forum reports, read through search summaries).
- **Asking when unsure is the old answer.** Horvitz's mixed-initiative principles (CHI '99, read):
  use dialog to resolve key uncertainties, make a poor guess cheap, and prefer doing less when
  unsure — with one threshold below which a system asks and another above which it acts. Studies of
  cockpit automation put the surprises where a system changes its own mode from the operator's
  input and does not show it (Sarter and Woods; read through summaries only).

The costs here are lopsided, which is what the asking is placed around. A question read as a new
Source costs a paid run of about 35 seconds and a proposal the reader can throw away. A new Source
read as a question costs a read-only answer. A message read as a Correction rewrites a pending
Changeset, which is the expensive one — so it is the one the card chip, the forced question cases
and the kept previous version all guard.

**This does not contradict 0006's "the model does not hold a proposal back to ask a question
first".** That sentence is about what a proposal _says_ ("which Thursday?"), where a complete best
guess to correct did as well as asking first. This question is about what the reader _meant to do_,
asked before anything is spent.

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

The first model call a Thread makes for a typed admin message is the sorter's, before any
extraction or answer, so every one costs a call more than it did — a question and an instruction
need telling apart even with no card pending. A Changeset now has a
previous version to restore, which M2-64's "the reader is shown what changed" needs anyway.
