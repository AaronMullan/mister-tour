-- M2-68 (#35) — a question about the Tour, and its answer, in the asker's Thread.
--
-- The enum value only. The next file names it in CHECKs and a policy, and a migration cannot add an
-- enum value and use it in the same transaction (AGENTS.md, `55P04`), so they are two files as the
-- clarifying question's were.

alter type public.thread_message_kind add value if not exists 'question';

comment on type public.thread_message_kind is
  'What a Thread message is: a Source the Person dropped in, drawn as the card for its Changeset '
  '(M2-63); a Correction they made to one (M2-64); a clarifying question the app asked about a '
  'message it could not sort, holding that message until the reader answers (M2-64, ADR 0008); or '
  'a question the Person asked about the Tour, with the answer the app gave (M2-68).';
