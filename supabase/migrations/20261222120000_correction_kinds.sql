-- M2-64 (#31) — a Correction revises a pending Changeset, and the version it replaced is kept.
--
-- The enum values only. The next file names them in a CHECK and a partial index, and a migration
-- cannot add an enum value and use it in the same transaction (AGENTS.md, `55P04`), so they are
-- two files as M2-15's and M2-81's were.
--
-- `superseded` is a Changeset a Correction replaced. It is kept, item decisions and all, because
-- ADR 0008 says a Correction that was a misreading is undone in one step, and undoing it puts this
-- version back.
--
-- `undone` is a revision the reader took back. Kept rather than deleted, as a discarded Changeset
-- is (M2-01: "a Changeset somebody looked at and threw away stays on the record"). It is not
-- `discarded`, because a discarded Changeset ends its Source's card and an undone one does not:
-- the version before it is live again.

alter type public.changeset_status add value if not exists 'superseded';
alter type public.changeset_status add value if not exists 'undone';

comment on type public.changeset_status is
  'proposed: waiting for a decision. applied: written to the tour. discarded: thrown away. '
  'superseded: replaced by a revision a Correction made, kept so the Correction can be undone. '
  'undone: a revision the reader took back, which put the version before it back (M2-64).';

alter type public.thread_message_kind add value if not exists 'correction';

comment on type public.thread_message_kind is
  'What a Thread message is: a Source the Person dropped in, drawn as the card for its Changeset '
  '(M2-63), or a Correction they made to one (M2-64). Questions and answers are added by M2-68, '
  'and the clarifying question by the slice of M2-64 that wires the sorter into /chat.';
