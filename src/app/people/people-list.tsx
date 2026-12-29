"use client";

import { useActionState, useState } from "react";

import { SaveState } from "@/components/save-state";
import { cn } from "@/lib/cn";
import { TOUR_ACCESS_LEVELS, type TourAccess } from "@/lib/supabase/types";
import type { DirectoryPerson, TourMember } from "@/lib/tour/people";

import { addToTour, createPerson, removeFromTour, savePerson, setMembership } from "./actions";
import { IDLE, type WriteState } from "./write-state";

/**
 * The PEOPLE screen's controls (M2-28 item 3).
 *
 * **There is no artboard for this screen.** `design/TourView.dc.html` draws the PEOPLE tab and
 * nothing behind it, which is why `tour-chrome.tsx` has rendered that tab as dim, unclickable text
 * since M1c-03 with a comment saying so. So the frame is the Tour view's, unchanged, and everything
 * inside it is built out of parts that already exist — the day editor's fields and buttons, the
 * Tour view's section headings, `SaveState` for every outcome. Nothing is invented, which is the
 * call `/chat` made for the same reason and states in the same words.
 *
 * **A row is one Person and one membership, and those are two records with two rules.** The Person —
 * name, email, phone, notes — is organization-level and written by `person_update_org_admin`; the
 * role and the access level are `tour_person` and written by `tour_person_update_admin`. They are
 * drawn as two forms in one row rather than one form, because a single SAVE writing both would
 * report one outcome for two writes that can fail separately, and because "change what Priya's
 * number is" and "make Priya an admin" are not the same decision even when the same person makes
 * both in the same minute.
 *
 * **The row opens rather than being a form all the time.** Eight crew with six fields each is
 * forty-eight inputs on a screen whose common use is reading a phone number. Closed, a row is the
 * name, the role, the access and the number; open, it is the editor. Collapsed state is per row and
 * lives here, so nothing is remembered across a reload — there is no state worth persisting and a
 * remembered-open row is one that surprises the next person to look.
 */

const FIELD =
  "bg-ground border-rule focus:border-blue text-ink text-15 placeholder:text-faint h-9 min-w-0 border px-2";

const LABEL = "font-label text-dim text-11 tracking-16 uppercase";

const BUTTON =
  "font-label border-rule text-blue text-12 tracking-16 h-9 cursor-pointer border px-3 font-medium uppercase";

const ACCESS_LABEL: Record<TourAccess, string> = {
  admin: "Admin",
  member: "Member",
};

export function PeopleList({
  tourId,
  members,
  directory,
  mayEdit,
}: {
  tourId: string;
  members: TourMember[];
  /** Everybody this reader can see who is not already on the Tour. */
  directory: DirectoryPerson[];
  mayEdit: boolean;
}) {
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-3">
        <h2 className="font-label text-blue text-13 tracking-22 font-bold uppercase">
          On this tour
        </h2>

        {members.length === 0 ? (
          <p className="text-dim text-15 text-pretty">
            Nobody is on this tour yet — not even whoever set it up, which means somebody wrote the
            tour straight into the database.
          </p>
        ) : (
          <ul className="flex flex-col">
            {members.map((member) => (
              <MemberRow key={member.id} member={member} mayEdit={mayEdit} />
            ))}
          </ul>
        )}
      </section>

      {mayEdit && (
        <>
          <AddExisting tourId={tourId} directory={directory} />
          <AddNew tourId={tourId} />
        </>
      )}
    </div>
  );
}

/**
 * One Person on the Tour.
 *
 * **The access level says what it does, on the control**, because "Admin" beside a name reads as a
 * job title and it is not one. `20260820232411_rls_policies_sensitive.sql` is the authority: the
 * schema has no staff flag, so `visibility = 'staff'` resolves to Tour admins, and this select is
 * therefore what decides who sees which hotel the band is sleeping in. CONTEXT.md keeps `role` and
 * `access` apart in the glossary for the same reason and the two are drawn apart here.
 */
function MemberRow({ member, mayEdit }: { member: TourMember; mayEdit: boolean }) {
  const [open, setOpen] = useState(false);
  const person = member.person;

  return (
    <li className="border-rule border-t last:border-b">
      <div className="flex min-h-14 items-center gap-3 py-2">
        <span className="flex min-w-0 grow flex-col gap-0.5">
          <span className="text-15 truncate">{person?.full_name ?? "Somebody you can't read"}</span>
          <span className="text-dim text-12">
            {[
              member.role,
              member.access === "admin" ? "Tour admin" : null,
              person?.phone,
              person?.email,
            ]
              .filter(Boolean)
              .join(" · ") || "No role, no number"}
          </span>
        </span>

        {/*
          Whether an account has been claimed, as a state and never as a control — an account is
          linked to a Person by an invite and by nothing else (docs/adr/0005), and creating one is
          `npm run invite`, which needs the secret key. The badge is here because "invited and never
          signed in" against "on the tour and reading it" is the question an admin actually has, and
          nothing in the app could answer it.
        */}
        {person?.claimed ? (
          <span className="font-label text-green border-green text-11 tracking-14 shrink-0 border px-1.5 py-px uppercase">
            Signed in
          </span>
        ) : (
          <span className="font-label text-dim border-rule text-11 tracking-14 shrink-0 border px-1.5 py-px uppercase">
            No account
          </span>
        )}

        {mayEdit && (
          <button
            type="button"
            onClick={() => setOpen((was) => !was)}
            aria-expanded={open}
            className={cn(BUTTON, "shrink-0")}
          >
            {open ? "Close" : "Edit"}
          </button>
        )}
      </div>

      {open && person && (
        <div className="border-rule-soft flex flex-col gap-4 border-t py-3.5">
          <PersonForm person={person} />
          <MembershipForm member={member} />
        </div>
      )}

      {/*
        An open row whose Person did not resolve. It cannot happen while `person_select_colleague`
        admits everyone who shares a Tour — being on this Tour is that — so this is the shape the
        type has rather than a state the app produces. Drawn rather than dropped because the
        membership is still removable and an admin looking at a row they cannot read needs the one
        control that still means something.
      */}
      {open && !person && (
        <div className="border-rule-soft flex flex-col gap-4 border-t py-3.5">
          <p className="text-dim text-14 text-pretty">
            This membership points at a Person this account cannot read. Removing it takes their
            access to the tour away; it does not delete them.
          </p>
          <MembershipForm member={member} />
        </div>
      )}
    </li>
  );
}

/**
 * Name, email, phone, notes — the `person` row, written by `person_update_org_admin`.
 *
 * **Controlled, and every form on this screen is, for the reason `travel-editor.tsx` measured.**
 * React resets a form once its action answers, restoring each field's DOM default — so an
 * over-length refusal saying "trim it and save again" was drawn over a field that had already
 * reverted to the stored value, and there was nothing left to trim. `src/app/tour-actions.ts` argues
 * that nothing truncates because "the text is still on the screen", which is a promise a form that
 * resets itself does not keep. Found by PR #73's triage. `schedule-editor.tsx` and `day-notes.tsx`
 * had it too, which was M2-30's first half, until M3-14 made them controlled as well.
 */
function PersonForm({ person }: { person: DirectoryPerson }) {
  const [fields, setFields] = useState({
    full_name: person.full_name,
    phone: person.phone ?? "",
    email: person.email ?? "",
    notes: person.notes ?? "",
  });
  const bind = (name: keyof typeof fields) => ({
    name,
    value: fields[name],
    onChange: (event: { target: { value: string } }) =>
      setFields((was) => ({ ...was, [name]: event.target.value })),
  });
  const [state, formAction, pending] = useActionState(savePerson, IDLE);

  return (
    <form action={formAction} className="flex flex-col gap-2">
      <input type="hidden" name="person_id" value={person.id} />

      <div className="flex flex-wrap items-end gap-2.5">
        <Field label="Name" className="min-w-44 flex-1">
          <input {...bind("full_name")} required className={cn(FIELD, "w-full")} />
        </Field>
        <Field label="Phone" className="w-40">
          <input
            {...bind("phone")}
            type="tel"
            placeholder="+1 831 555 0147"
            className={cn(FIELD, "w-full font-mono")}
          />
        </Field>
        <Field label="Email" className="min-w-52 flex-1">
          {/*
            `type="email"` for the keyboard and the browser's own shape check, and nothing here
            validates further. An address is deliberately not unique on `person` — venues and
            promoters share generic addresses between several people (docs/adr/0005) — and this is
            the column the next invite is sent to, which is why extraction may propose it on a
            create and never on an update. A human typing it is the decision that rule defers to.
          */}
          <input {...bind("email")} type="email" className={cn(FIELD, "w-full")} />
        </Field>
      </div>

      <Field label="Notes">
        <input
          {...bind("notes")}
          placeholder="Vegetarian, drives the van on the Portland leg"
          className={cn(FIELD, "w-full")}
        />
      </Field>

      <div className="flex items-center gap-2">
        <button type="submit" disabled={pending} className={BUTTON}>
          {pending ? "Saving" : "Save person"}
        </button>
      </div>

      <SaveState state={state} />
    </form>
  );
}

/** Role and access — the `tour_person` row, written by `tour_person_update_admin`. */
function MembershipForm({ member }: { member: TourMember }) {
  /*
   * `role` is controlled for `PersonForm`'s reason. `access` is not, and does not need to be: it is
   * an uncontrolled `<select>` with a `defaultValue`, so React sets the `selected` attribute a form
   * reset restores — which is the asymmetry `travel-editor.tsx` traced and the reason a *controlled*
   * select is the one that breaks.
   */
  const [role, setRole] = useState(member.role ?? "");
  const [state, formAction, pending] = useActionState(setMembership, IDLE);
  const [removeState, removeAction, removing] = useActionState(removeFromTour, IDLE);

  return (
    <div className="flex flex-col gap-2">
      <form action={formAction} className="flex flex-col gap-2">
        <input type="hidden" name="membership_id" value={member.id} />

        <div className="flex flex-wrap items-end gap-2.5">
          <Field label="Role on this tour" className="min-w-44 flex-1">
            <input
              name="role"
              value={role}
              onChange={(event) => setRole(event.target.value)}
              placeholder="FOH, tour manager, driver"
              className={cn(FIELD, "w-full")}
            />
          </Field>
          <Field label="Access" className="w-36">
            <select
              name="access"
              defaultValue={member.access}
              className={cn(FIELD, "w-full cursor-pointer")}
            >
              {TOUR_ACCESS_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {ACCESS_LABEL[level]}
                </option>
              ))}
            </select>
          </Field>
          <button type="submit" disabled={pending} className={BUTTON}>
            {pending ? "Saving" : "Save role"}
          </button>
        </div>

        <p className="text-faint text-12 max-w-125 text-pretty">
          A role is a job title and changes nothing. Access does: an admin edits every Day on this
          tour and reads every staff-only booking and flight on it, which a member does not.
        </p>

        <SaveState state={state} />
      </form>

      <form action={removeAction} className="flex flex-col gap-1">
        <input type="hidden" name="membership_id" value={member.id} />
        <button type="submit" disabled={removing} className={cn(BUTTON, "text-dim w-fit")}>
          {removing ? "…" : "Take off this tour"}
        </button>
        <p className="text-faint text-12 max-w-125 text-pretty">
          They keep their record and lose the tour — every Day on it stops being readable. Anything
          they are on stays on it, so a driver taken off here is still on the van run until somebody
          removes them there.
        </p>
        <SaveState state={removeState} />
      </form>
    </div>
  );
}

/**
 * Put somebody who already exists on the Tour.
 *
 * **The pool is narrower than "the organization" and the sentence under it says so**, because the
 * alternative is an admin looking for a name that is not there and concluding the screen is broken.
 * `person_select_colleague` is `self or shares a Tour with you`, plus the venue contacts — there is
 * no organization-wide select on `person` and adding one is docs/adr/0002's decision, not this
 * screen's. `src/lib/tour/people.ts` has the whole limit.
 */
function AddExisting({ tourId, directory }: { tourId: string; directory: DirectoryPerson[] }) {
  const [person, setPerson] = useState("");
  const [role, setRole] = useState("");
  const [generation, setGeneration] = useState(0);
  const [state, formAction, pending] = useActionState(
    async (previous: WriteState, formData: FormData) => {
      const next = await addToTour(previous, formData);

      if (next.status === "saved") {
        setPerson("");
        setRole("");
      }

      // Every answer, because that is when React resets the form — see `travel-editor.tsx`.
      setGeneration((was) => was + 1);

      return next;
    },
    IDLE,
  );

  if (directory.length === 0) {
    return null;
  }

  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-label text-blue text-13 tracking-22 font-bold uppercase">
        Add somebody already on file
      </h2>

      <form action={formAction} className="flex flex-col gap-2">
        <input type="hidden" name="tour_id" value={tourId} />

        <div className="flex flex-wrap items-end gap-2.5">
          <Field label="Who" className="min-w-52 flex-1">
            <select
              key={generation}
              name="person_id"
              defaultValue={person}
              onChange={(event) => setPerson(event.target.value)}
              required
              className={cn(FIELD, "w-full cursor-pointer")}
            >
              <option value="" disabled>
                Pick somebody…
              </option>
              {directory.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.full_name}
                  {person.email ? ` — ${person.email}` : ""}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Role on this tour" className="min-w-40 flex-1">
            <input
              name="role"
              value={role}
              onChange={(event) => setRole(event.target.value)}
              placeholder="FOH, driver"
              className={cn(FIELD, "w-full")}
            />
          </Field>
          <button type="submit" disabled={pending} className={BUTTON}>
            {pending ? "Adding" : "Add"}
          </button>
        </div>

        <p className="text-faint text-12 max-w-125 text-pretty">
          This is everybody this account can already see — the crew on your other tours, and the
          contacts at venues you can read. Somebody nobody has put on a tour yet will not be here;
          add them below instead.
        </p>

        <SaveState state={state} />
      </form>
    </section>
  );
}

/** Create a Person and put them on the Tour. See `createPerson` for why it is two statements. */
function AddNew({ tourId }: { tourId: string }) {
  const blank = { full_name: "", role: "", phone: "", email: "" };
  const [fields, setFields] = useState(blank);
  const bind = (name: keyof typeof fields) => ({
    name,
    value: fields[name],
    onChange: (event: { target: { value: string } }) =>
      setFields((was) => ({ ...was, [name]: event.target.value })),
  });
  const [state, formAction, pending] = useActionState(
    async (previous: WriteState, formData: FormData) => {
      const next = await createPerson(previous, formData);

      if (next.status === "saved") {
        setFields(blank);
      }

      return next;
    },
    IDLE,
  );

  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-label text-blue text-13 tracking-22 font-bold uppercase">
        Add somebody new
      </h2>

      <form action={formAction} className="flex flex-col gap-2">
        <input type="hidden" name="tour_id" value={tourId} />

        <div className="flex flex-wrap items-end gap-2.5">
          <Field label="Name" className="min-w-44 flex-1">
            <input {...bind("full_name")} required className={cn(FIELD, "w-full")} />
          </Field>
          <Field label="Role on this tour" className="min-w-36 flex-1">
            <input {...bind("role")} placeholder="FOH, driver" className={cn(FIELD, "w-full")} />
          </Field>
          <Field label="Phone" className="w-40">
            <input {...bind("phone")} type="tel" className={cn(FIELD, "w-full font-mono")} />
          </Field>
          <Field label="Email" className="min-w-52 flex-1">
            <input {...bind("email")} type="email" className={cn(FIELD, "w-full")} />
          </Field>
          <button type="submit" disabled={pending} className={BUTTON}>
            {pending ? "Adding" : "Add"}
          </button>
        </div>

        {/*
          Said plainly, because it is the one thing on this screen a tour manager will otherwise
          assume. Adding somebody to the tour is not inviting them: an account is linked to a Person
          by an invite and by nothing else (docs/adr/0005), and minting one needs the secret key, so
          it is `npm run invite` and not a button. Until then this Person is a record the sheets can
          name and nobody can sign in as.
        */}
        <p className="text-faint text-12 max-w-125 text-pretty">
          This puts them on the tour and sends nothing. They can be named on a day sheet, put on a
          flight and given a room straight away; signing in needs an invite, which is still a
          command somebody runs.
        </p>

        <SaveState state={state} />
      </form>
    </section>
  );
}

function Field({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label className={cn("flex flex-col gap-1", className)}>
      <span className={LABEL}>{label}</span>
      {children}
    </label>
  );
}
