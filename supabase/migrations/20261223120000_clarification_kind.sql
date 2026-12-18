-- M2-64 (#31), slice 2 — the clarifying question ADR 0008 puts in the Thread.
--
-- The enum value only. The next file names it in CHECKs and a policy, and a migration cannot add an
-- enum value and use it in the same transaction (AGENTS.md, `55P04`), so they are two files as
-- slice 1's were.
--
-- `clarification` and not `question`, because M2-68 (#35) adds a reader's question to the Thread
-- and that is the word CONTEXT.md will want for it. This one is the app asking the reader.

alter type public.thread_message_kind add value if not exists 'clarification';

comment on type public.thread_message_kind is
  'What a Thread message is: a Source the Person dropped in, drawn as the card for its Changeset '
  '(M2-63); a Correction they made to one (M2-64); or a clarifying question the app asked about a '
  'message it could not sort, holding that message until the reader answers (M2-64, ADR 0008). '
  'Questions and answers are added by M2-68.';
