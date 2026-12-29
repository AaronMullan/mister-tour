"use client";

import Link from "next/link";
import { useActionState, useId, useState } from "react";

import { SaveState } from "@/components/save-state";
import { cn } from "@/lib/cn";
import type { EditorVenueContact } from "@/lib/tour/day-editor";

import { addVenueContact, removeVenueContact, saveVenue } from "./actions";
import { useTouched } from "./touched";
import { useUnsaved } from "./unsaved";
import { IDLE, type WriteState } from "./write-state";

/**
 * The VENUE card, which can now be typed into (M2-49).
 *
 * **The affordance is the canvas's and not this file's invention**, which is the thing M1c-07 could
 * not do and said so: `design/DayEditor.dc.html` draws the block with a name, a LINKED badge, an
 * address and notes and no control at all, so the read-only card it shipped was the honest answer
 * rather than a shortfall. M2-51's canvas answers it — the DAY EDITOR GAPS artboard draws this card
 * with an ADDRESS field and a CONTACT row carrying ADD, and that is what is built here.
 *
 * **Two things on that artboard are deliberately not built.** CHANGE, beside the LINKED badge, is
 * the Venue picker: its own artboard (VENUE PICKER on the same canvas), a search over every Venue
 * the organization holds, and a NEW VENUE branch that creates one. It is a screen, not a control,
 * and M2-49's entry says in as many words that this task is not it. And the gap marks — the section
 * badge, the banner, the amber bar down a card's edge — are M2-51's grammar landing on the editor,
 * which is a sweep across all five requirements and not the venue's share of one.
 *
 * **A Venue outlives the Tour, and that is the reason for the sentence under the fields.** The next
 * run inherits whatever is typed here, and so does every advance extraction matches against it —
 * `supabase/seed.sql` argues this at length about the five seeded Venues. So the card says out loud
 * that this is not a note about tonight.
 */
export function VenueCard({
  dayId,
  venue,
  place,
  directory,
}: {
  dayId: string;
  venue: {
    id: string;
    name: string;
    address: string | null;
    capacity: number | null;
    timezone: string | null;
    notes: string | null;
    venue_person: EditorVenueContact[];
  } | null;
  /** Where the Day is, for the branch with no Venue — `placeOf`, never `placeDetailOf` (M2-37). */
  place: string | null;
  directory: DirectoryOption[];
}) {
  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2.5">
        <h2 className="font-label text-dim text-12 tracking-20 font-semibold uppercase">Venue</h2>
        <span className="bg-rule h-px flex-1" />
      </div>

      <div className="bg-card border-rule-soft flex flex-col gap-4 border px-4 py-3.5">
        {venue ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-15 font-semibold">{venue.name}</span>
              <span className="font-label text-blue border-blue text-11 tracking-14 border px-1.5 py-px uppercase">
                Linked
              </span>
            </div>

            <VenueFields dayId={dayId} venue={venue} />
            <VenueContacts
              dayId={dayId}
              contacts={venue.venue_person}
              directory={directory}
              venueName={venue.name}
            />
          </>
        ) : (
          <p className="text-dim text-14 text-pretty">
            {/*
              `placeOf` and not `placeDetailOf`, which is what this said until M2-37's review and
              which could never render anything. `placeDetailOf` returns null the moment `venueOf`
              is null (`day-list.ts`), and this branch is *only* reached when the Day has no Venue —
              so the left side of the `??` was unreachable and the card always read "Nowhere named
              yet." Latent while nothing could write `day.city`; live the moment the CITY box above
              could, which is AGENTS.md's widening rule landing two sections down the same screen.
              Anybody tempted to put the "detail" helper back: the two differ exactly here.
            */}
            No venue linked{place ? ` — the day is in ${place}` : ""}. One can&rsquo;t be linked
            from here yet.
          </p>
        )}
      </div>
    </section>
  );
}

const FIELD =
  "bg-ground border-rule focus:border-blue text-ink text-14 placeholder:text-faint h-9 min-w-0 border px-2";

const BUTTON =
  "font-label border-rule text-blue text-12 tracking-16 h-9 cursor-pointer border px-3 font-medium uppercase";

const LABEL = "font-label text-dim text-11 tracking-16 uppercase";

/**
 * The Venue's own four columns.
 *
 * **One form and one Save, where M2-49's entry argued for one field at a time** — `saveVenue`
 * carries that argument, because it is a decision about the write rather than about the layout.
 *
 * **Controlled, for the reason `day-city.tsx` measured**: React restores every control to its DOM
 * default when the action answers, so an uncontrolled box drops what was typed under a refusal
 * telling the reader to change it. All four are refusable here — an over-long address, a capacity
 * that is not a number, a zone that is not a region name `Intl` knows — so all four are held.
 *
 * It costs the divergence `day-city.tsx` records, and the zone is where it shows. Driven on
 * `next dev`: `america/los_angeles` saved, the row read `America/Los_Angeles`, and the box kept the
 * lower-case spelling until the next load.
 *
 * **The name and the city are not fields here**, which the on-screen hint said in full until M3-14
 * cut it to a line. They say which Venue this is, so changing one is choosing a different Venue —
 * the picker the card's own comment declines to build. A Venue belongs to the organization, so the
 * line that stayed is the one a reader needs: what is typed here is inherited by the next run.
 */
function VenueFields({
  dayId,
  venue,
}: {
  dayId: string;
  venue: {
    address: string | null;
    capacity: number | null;
    timezone: string | null;
    notes: string | null;
  };
}) {
  const touched = useTouched();
  const [state, formAction, pending] = useActionState(
    async (previous: WriteState, formData: FormData) => {
      const sentAt = touched.now();
      const next = await saveVenue(previous, formData);

      if (next.status === "saved") {
        touched.forget(sentAt);
      }

      return next;
    },
    IDLE,
  );
  const [address, setAddress] = useState(venue.address ?? "");
  const [capacity, setCapacity] = useState(venue.capacity === null ? "" : String(venue.capacity));
  const [timezone, setTimezone] = useState(venue.timezone ?? "");
  const [notes, setNotes] = useState(venue.notes ?? "");
  const {
    form: trackForm,
    dirty,
    onChange: trackChange,
    onSubmit: trackSubmit,
  } = useUnsaved(state, state.status === "saved");

  const addressField = useId();
  const capacityField = useId();
  const timezoneField = useId();
  const notesField = useId();

  return (
    <form
      ref={trackForm}
      onSubmit={trackSubmit}
      action={formAction}
      onFocus={touched.onFocus}
      onChange={(event) => {
        touched.onChange(event);
        trackChange();
      }}
      className="flex flex-col gap-2.5"
    >
      <input type="hidden" name="day_id" value={dayId} />
      <input type="hidden" name="changed" value={touched.names} />

      <div className="flex flex-col gap-1">
        <label htmlFor={addressField} className={LABEL}>
          Address
        </label>
        <input
          id={addressField}
          name="address"
          type="text"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          placeholder="Street, town, postcode — what a driver types in"
          className={cn(FIELD, "w-full")}
        />
      </div>

      <div className="flex flex-wrap gap-2.5">
        <div className="flex flex-col gap-1">
          <label htmlFor={capacityField} className={LABEL}>
            Capacity
          </label>
          <input
            id={capacityField}
            name="capacity"
            /*
              `inputMode` and not `type="number"`, which brings a spinner, a locale-dependent
              decimal separator and a browser that silently reports an empty string for anything it
              dislikes — so a typo arrives as "clear this column" rather than as a refusal. The
              server parses the text and says what was wrong with it (`counted`).
            */
            type="text"
            inputMode="numeric"
            value={capacity}
            onChange={(event) => setCapacity(event.target.value)}
            placeholder="800"
            className={cn(FIELD, "w-24 font-mono")}
          />
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor={timezoneField} className={LABEL}>
            Time zone
          </label>
          <input
            id={timezoneField}
            name="timezone"
            type="text"
            value={timezone}
            onChange={(event) => setTimezone(event.target.value)}
            placeholder="America/Los_Angeles"
            className={cn(FIELD, "w-60 font-mono")}
          />
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor={notesField} className={LABEL}>
          Notes
        </label>
        <textarea
          id={notesField}
          name="notes"
          rows={2}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          placeholder="Load-in, parking, where the dock is — what the next visit will want to know."
          className="bg-ground border-rule focus:border-blue text-ink text-14 placeholder:text-faint min-h-16 border px-3 py-2"
        />
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <button type="submit" disabled={pending} className={BUTTON}>
          {pending ? "Saving" : "Save"}
        </button>
        <SaveState state={state} dirty={dirty} />
      </div>

      <p className="text-dim text-13 text-pretty">
        The venue outlives this tour: the next run here inherits what is typed.
      </p>
    </form>
  );
}

export type DirectoryOption = { id: string; full_name: string; phone: string | null };

/**
 * Who to ring at this Venue.
 *
 * Built out of `assignment-list.tsx`'s parts rather than invented, and the differences from it are
 * the two that matter. The pool is the whole readable directory instead of the Tour's roster, which
 * `addVenueContact` argues — a venue contact is deliberately somebody on no Tour. And a row is drawn
 * with what the Day Sheet already prints for a contact, `ROLE  Name · phone`, because that is the
 * line this record exists to fill in (`design/Main.dc.html`).
 */
function VenueContacts({
  dayId,
  contacts,
  directory,
  venueName,
}: {
  dayId: string;
  contacts: EditorVenueContact[];
  directory: DirectoryOption[];
  venueName: string;
}) {
  /*
   * Somebody already attached is not offered again. `venue_person_unique_per_venue` refuses the
   * duplicate anyway, so this is about the control and not about correctness — the constraint is
   * what makes it safe, and `assignment-list.tsx` makes the same call for the same reason.
   */
  const taken = new Set(contacts.map((contact) => contact.person?.id).filter(Boolean));
  const available = directory.filter((person) => !taken.has(person.id));

  return (
    <div className="flex flex-col gap-1.5">
      <h3 className={LABEL}>Contacts</h3>

      {contacts.length === 0 ? (
        <p className="text-faint text-13">Nobody to ring at {venueName} yet.</p>
      ) : (
        <ul className="flex flex-col">
          {contacts.map((contact) => (
            <ContactRow key={contact.id} dayId={dayId} contact={contact} />
          ))}
        </ul>
      )}

      {/*
        Three states and not two, which is the shape PR #73's triage found on the assignment list:
        `available > 0 ? form : (directory > 0 && …)` renders nothing at all when the directory is
        empty, so a reader saw no control and no reason. An empty directory is reachable here two
        ways — a read that failed and logged, and an organization whose only People are already on
        this Venue.
      */}
      {available.length > 0 ? (
        <AddContact dayId={dayId} candidates={available} />
      ) : directory.length > 0 ? (
        <p className="text-faint text-12">Everybody you can see is already a contact here.</p>
      ) : (
        <p className="text-faint text-12">
          There is nobody on file to add.{" "}
          <Link href="/people" className="text-blue">
            The people screen
          </Link>{" "}
          is where somebody new is created.
        </p>
      )}
    </div>
  );
}

/**
 * One contact.
 *
 * A row whose Person did not resolve is drawn unnamed rather than dropped, which is
 * `assignment-list.tsx`'s call and the opposite of `venueContactsOf`'s on the Day Sheet: this row
 * carries REMOVE, and dropping it would leave an admin looking at a contact they can neither read
 * nor take off. It cannot arise today — `person_select_venue_contact` admits the contacts at every
 * Venue the reader can see, and this is one — so it is a shape the type has rather than a state the
 * app produces.
 */
function ContactRow({ dayId, contact }: { dayId: string; contact: EditorVenueContact }) {
  const [state, formAction, pending] = useActionState(removeVenueContact, IDLE);

  return (
    <li className="border-rule-soft flex flex-col border-b py-1.5 last:border-b-0">
      <div className="flex items-center gap-3">
        <span className="text-14 min-w-0 flex-1 truncate">
          <span className="font-label text-dim text-13 tracking-14 mr-2.5 uppercase">
            {contact.role ?? "Contact"}
          </span>
          {contact.person?.full_name ?? "Somebody you can't read"}
          {contact.person?.phone ? ` · ${contact.person.phone}` : ""}
        </span>
        <form action={formAction}>
          <input type="hidden" name="day_id" value={dayId} />
          <input type="hidden" name="contact_id" value={contact.id} />
          <button
            type="submit"
            disabled={pending}
            className="font-label text-dim text-11 tracking-16 h-touch -my-3 cursor-pointer px-2 uppercase"
          >
            {pending ? "…" : "Remove"}
          </button>
        </form>
      </div>
      <SaveState state={state} />
    </li>
  );
}

/**
 * The add row.
 *
 * The select is keyed on a generation rather than on its own value, because React never sets the
 * `selected` attribute a form reset restores for a controlled `<select>` — the measurement is in
 * AGENTS.md and the worked example is `travel-editor.tsx`. Keying it on the value instead would
 * remount it on every press of an arrow key.
 *
 * **The pool is everyone this reader can already see**: colleagues across every Tour, and the
 * contacts at Venues they can read (`visibleDirectory`). Until M3-14 the hint also said that
 * somebody on file nowhere has to be created on the PEOPLE screen, and that this puts them on a
 * Tour, where a promoter's box office does not belong. That is still true and is now only here: the
 * empty state below links to PEOPLE when there is nobody at all to offer.
 */
function AddContact({ dayId, candidates }: { dayId: string; candidates: DirectoryOption[] }) {
  const personField = useId();
  const [person, setPerson] = useState("");
  const [role, setRole] = useState("");
  const [generation, setGeneration] = useState(0);

  const [state, formAction, pending] = useActionState(
    async (previous: WriteState, formData: FormData) => {
      const next = await addVenueContact(previous, formData);

      if (next.status === "saved") {
        setPerson("");
        setRole("");
      }

      // Every answer, because that is when React resets the form.
      setGeneration((was) => was + 1);

      return next;
    },
    IDLE,
  );
  const {
    form: trackForm,
    dirty,
    onChange: trackChange,
    onSubmit: trackSubmit,
  } = useUnsaved(state, state.status === "saved", true);

  return (
    <form
      ref={trackForm}
      onSubmit={trackSubmit}
      action={formAction}
      onChange={trackChange}
      className="flex flex-col gap-1 pt-1"
    >
      <div className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="day_id" value={dayId} />
        <label htmlFor={personField} className="sr-only">
          Who to add as a contact
        </label>
        <select
          key={generation}
          id={personField}
          name="person_id"
          defaultValue={person}
          onChange={(event) => setPerson(event.target.value)}
          required
          className={cn(FIELD, "max-w-56 flex-1 cursor-pointer")}
        >
          <option value="" disabled>
            Add a contact…
          </option>
          {candidates.map((candidate) => (
            <option key={candidate.id} value={candidate.id}>
              {candidate.full_name}
              {candidate.phone ? ` — ${candidate.phone}` : ""}
            </option>
          ))}
        </select>
        <input
          name="role"
          value={role}
          onChange={(event) => setRole(event.target.value)}
          placeholder="Role"
          aria-label="Role"
          className={cn(FIELD, "w-32")}
        />
        <button type="submit" disabled={pending} className={BUTTON}>
          {pending ? "Adding" : "Add"}
        </button>
      </div>
      <SaveState state={state} dirty={dirty} />

      <p className="text-dim text-13 text-pretty">
        Everyone you can already see, on any tour or venue.
      </p>
    </form>
  );
}
