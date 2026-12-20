-- M2-68 (#35), slice 2 — a clarifying question with no card to be about (docs/adr/0008).
--
-- A tour admin's message is now sorted with no card named above the input as well, between a
-- question about the Tour and a new Source, and when the sorter cannot tell, the app asks. Until now
-- a clarifying question was always about a pending card, because the only choice it offered was
-- between a new Source and a Correction to that card, and `thread_message_about_matches_kind` held
-- every clarification to one. Now a clarification may be about no card; nothing else may be about
-- one, as before.
--
-- Nothing else changes. The foreign key already allows a null (a composite key with a null in it is
-- not checked), `thread_message_insert_clarification` asks nothing of `about_message_id`, and the
-- column is already granted. A clarification with no card is not removed with any card, so it stays
-- until it is answered or the reader removes it.

alter table public.thread_message
  drop constraint thread_message_about_matches_kind,
  add constraint thread_message_about_matches_kind
    check (kind = 'clarification' or about_message_id is null);

comment on column public.thread_message.about_message_id is
  'For a clarifying question: the card the message might correct (M2-64), or null when it was '
  'typed with no card named and the question is between a question and a new Source (M2-68).';
