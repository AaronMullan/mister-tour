-- A Model call can sort a typed message (M2-81, #84; ADR 0008).
--
-- ADR 0008 has a model sort what a tour admin types into the Thread, a new Source or a Correction to
-- the card above the input (and a question, once M2-68 builds questions), and ask when it is unsure.
-- That call runs before any Source exists, so it cannot be an `extraction` or a `correction`, both of
-- which `begin_model_call` refuses without a Source. Matching a typed answer to the clarifying
-- question is the same purpose: it is the same act of sorting the message, finished.
--
-- Two files, because the next one names `sort` in `begin_model_call` and a migration cannot add an
-- enum value and use it in the same transaction (AGENTS.md, `55P04`).

alter type public.model_call_purpose add value if not exists 'sort';

comment on type public.model_call_purpose is
  'What the model was asked to do: extract a Source, revise a Changeset from a Correction, answer '
  'a question about the Tour (ADR 0006), or sort a typed message into one of those (ADR 0008). '
  'Every purpose counts against the same per-Person daily cap (M2-66).';
