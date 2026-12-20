-- M2-68 (#35) — a question about the Tour, and its answer, in the asker's Thread (ADR 0006).
--
-- Anybody on the Tour may ask. The answer is read-only, names the record each fact came from, and
-- says "not on the tour" rather than guessing; an instruction from somebody who is not a tour admin
-- is answered "only a tour admin can change the tour". All of that is `src/lib/tour/question.ts`.
-- This file is where a question and its answer are kept.
--
-- ONE ROW, WRITTEN ONCE THE ANSWER IS IN. The question and its answer go in together, after the
-- model call, so there is no "being answered" state for the Thread to tell apart from "not
-- answered": a call that fails writes nothing, and the question goes back in the box. `content` is
-- the question as typed, `answer` is the sentence shown, `answered_as` is which of the three kinds
-- of reply it was, and `cites` is the records it named, as they were labelled when it was answered.
--
-- THE ASKER WRITES IT, with their own session, so the answer is not something the database can
-- vouch for: a Person can put any answer they like in their own Thread by calling PostgREST
-- directly. That is accepted. The row is read by that Person and nobody else
-- (`thread_message_select_own`), so a forged answer misleads only its forger, and nothing reads it
-- back into the Tour. A writer that could vouch for it would be the secret key, which this app keeps
-- off every path a session can reach.
--
-- READ-ONLY IS NOT THIS FILE'S TO ENFORCE. What makes an answer read-only is that the code path
-- answering it holds no write to the Tour (ADR 0006); this row is the Thread, and touches nothing on
-- the Tour either.

alter table public.thread_message
  add column answer      text,
  add column answered_as text,
  add column cites       jsonb,

  add constraint thread_message_answered_as_check
    check (answered_as in ('answer', 'not_on_tour', 'instruction')),

  -- A question carries its answer, and nothing else carries one.
  add constraint thread_message_answer_matches_kind
    check ((kind = 'question') = (answer is not null)),
  add constraint thread_message_answered_as_matches_kind
    check ((kind = 'question') = (answered_as is not null)),
  add constraint thread_message_cites_matches_kind
    check ((kind = 'question') = (cites is not null)),

  -- A list of `{label, href}`: the shape is the app's, the list is the database's.
  add constraint thread_message_cites_is_array
    check (cites is null or jsonb_typeof(cites) = 'array'),

  -- Bounded, because the asker's session writes it and no model call stands between a direct
  -- PostgREST insert and the row (PR #96's review). `MAX_CITES` in `src/lib/tour/question.ts`.
  add constraint thread_message_cites_bounded
    -- A `case`, so a non-array is refused by the check above rather than raising here.
    check (case when jsonb_typeof(cites) = 'array'
                then jsonb_array_length(cites) <= 20 and octet_length(cites::text) <= 8000
                else true end),

  add constraint thread_message_answer_length
    check (answer is null or char_length(btrim(answer)) between 1 and 4000),

  -- `MAX_QUESTION_CHARACTERS` in `src/lib/tour/paste.ts`. A question is a sentence, not a paste.
  add constraint thread_message_question_length
    check (kind <> 'question' or char_length(btrim(content)) <= 2000);

-- `content` is now the question as well as the clarifying question's held message.
alter table public.thread_message
  drop constraint thread_message_content_matches_kind,
  add constraint thread_message_content_matches_kind
    check ((kind in ('clarification', 'question')) = (content is not null));

comment on column public.thread_message.content is
  'For a clarifying question: the reader''s message it is asking about, not yet sent (M2-64). For '
  'a question: what the Person asked (M2-68).';
comment on column public.thread_message.answer is
  'For a question: the answer shown (M2-68). Written by the asker''s session; see the migration.';
comment on column public.thread_message.answered_as is
  'For a question: answer, not_on_tour, or instruction (somebody who is not a tour admin asked for '
  'a change) (M2-68).';
comment on column public.thread_message.cites is
  'For a question: the records the answer came from, as [{label, href}] labelled when it was '
  'answered (M2-68).';

-- Grants and policies ---------------------------------------------------------------------------
-- Column grants, as the clarifying question's are, so the columns that make a message a Source's or
-- a Correction's card stay the triggers' alone. No UPDATE on any of these: an answer is written
-- once, with its question.

grant insert (answer, answered_as, cites) on public.thread_message to authenticated;

-- Your own Thread only, on a Tour you are on. Not admin-only: anybody on the Tour may ask (ADR 0006).
create policy thread_message_insert_question on public.thread_message
  for insert to authenticated
  with check (
    kind = 'question'
    and person_id = (select private.current_person_id())
    and private.is_tour_member(tour_id)
  );
