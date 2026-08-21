import { DayTypeChip } from "@/components/day-type-chip";
import { MonoTime } from "@/components/mono-time";
import { PanelButton } from "@/components/panel-button";
import { SectionRule } from "@/components/section-rule";
import { DAY_TYPES } from "@/lib/supabase/types";

/**
 * A specimen of M1b: the tokens, the three faces and the four primitives on one page.
 *
 * This is here so the look and feel can be looked at, and because leaving the create-next-app
 * splash behind would leave a page painted in a palette this milestone deleted. M1c-03 replaces
 * it with the Tour view.
 */

const SURFACES = [
  { name: "ground", className: "bg-ground" },
  { name: "stripe", className: "bg-stripe" },
  { name: "card", className: "bg-card" },
  { name: "panel", className: "bg-panel" },
  { name: "selected", className: "bg-selected" },
  { name: "band-set", className: "bg-band-set" },
  { name: "band-confirmed", className: "bg-band-confirmed" },
];

const ROLES = [
  { name: "blue", className: "bg-blue" },
  { name: "green", className: "bg-green" },
  { name: "orange", className: "bg-orange" },
];

const INKS = [
  { name: "ink", className: "text-ink" },
  { name: "ink-soft", className: "text-ink-soft" },
  { name: "dim", className: "text-dim" },
  { name: "faint", className: "text-faint" },
];

const RAMP = [
  { name: "62", className: "text-62" },
  { name: "46", className: "text-46" },
  { name: "34", className: "text-34" },
  { name: "22", className: "text-22" },
  { name: "15", className: "text-15" },
  { name: "11", className: "text-11" },
];

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col">
      <header className="border-rule bg-panel px-gutter flex items-center justify-between border-b py-3.5">
        <span className="font-label text-blue text-13 tracking-22 font-bold uppercase">
          Mister Tour
        </span>
        <span className="font-label text-dim text-13 tracking-12 uppercase">M1b specimen</span>
      </header>

      <section className="px-gutter flex flex-col gap-3 pt-4 pb-2">
        <SectionRule label="Surfaces" />
        <div className="flex flex-wrap gap-2">
          {SURFACES.map((surface) => (
            <div key={surface.name} className="flex flex-col gap-1.5">
              <div className={`border-rule h-10 w-24 border ${surface.className}`} />
              <span className="text-dim text-11 font-mono">{surface.name}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="px-gutter flex flex-col gap-3 pt-4 pb-2">
        <SectionRule label="Roles" />
        <div className="flex flex-wrap gap-2">
          {ROLES.map((role) => (
            <div key={role.name} className="flex flex-col gap-1.5">
              <div className={`h-10 w-24 ${role.className}`} />
              <span className="text-dim text-11 font-mono">{role.name}</span>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-4">
          {INKS.map((ink) => (
            <span key={ink.name} className={`text-15 ${ink.className}`}>
              {ink.name}
            </span>
          ))}
        </div>
      </section>

      <section className="px-gutter flex flex-col gap-3 pt-4 pb-2">
        <SectionRule label="Day types" />
        <div className="flex flex-wrap items-center gap-2">
          {DAY_TYPES.map((dayType) => (
            <DayTypeChip key={dayType} dayType={dayType} />
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-4">
          {DAY_TYPES.map((dayType) => (
            <DayTypeChip key={dayType} dayType={dayType} variant="inline" />
          ))}
        </div>
      </section>

      <section className="px-gutter flex flex-col gap-3 pt-4 pb-2">
        <SectionRule label="Type" tone="dim">
          <span className="text-dim text-12 font-mono">17 steps</span>
        </SectionRule>
        <div className="flex flex-col gap-2">
          {RAMP.map((step) => (
            <div key={step.name} className="flex items-baseline gap-3">
              <span className="text-dim text-11 w-6 shrink-0 font-mono">{step.name}</span>
              <span className={`font-label leading-flush font-bold uppercase ${step.className}`}>
                2 Sep
              </span>
              <span className={step.className}>Juniper Ridge Memorial Library</span>
            </div>
          ))}
        </div>
      </section>

      <section className="px-gutter flex flex-col gap-3 pt-4 pb-2">
        <SectionRule label="Schedule">
          <span className="font-label text-ground bg-green text-11 tracking-16 px-1.5 py-0.5 uppercase">
            Staff only
          </span>
        </SectionRule>
        <div className="flex flex-col">
          <div className="min-h-touch flex items-baseline gap-3.5 py-2.5">
            <MonoTime time="19:00" className="w-16 shrink-0" />
            <span className="text-15">Doors</span>
          </div>
          <div className="bg-band-set border-orange min-h-touch flex items-center gap-3.5 border-y px-2 py-3">
            <MonoTime time="21:00" emphasis className="w-16 shrink-0" />
            <span className="flex flex-col gap-0.5">
              <span className="font-label text-orange text-20 tracking-14 font-bold uppercase">
                Set
              </span>
              <span className="text-ink-set text-13">80 minutes · hard curfew 22:30</span>
            </span>
          </div>
          <div className="min-h-touch flex items-center gap-3.5 py-2.5">
            <MonoTime time="00:30" offset={1} />
            <span className="font-label text-orange text-17 tracking-14 font-bold uppercase">
              Van call
            </span>
          </div>
        </div>
      </section>

      <section className="px-gutter flex flex-col gap-3 pt-4 pb-8">
        <SectionRule label="Buttons" tone="dim" />
        <div className="flex flex-wrap items-center gap-2">
          <PanelButton variant="primary">Copy as text</PanelButton>
          <PanelButton>Preview sheet</PanelButton>
          <PanelButton tone="blue">Add day</PanelButton>
          <PanelButton tone="dim">Reject</PanelButton>
          <PanelButton tone="blue" iconOnly aria-label="Print">
            <span aria-hidden>⎙</span>
          </PanelButton>
        </div>
      </section>
    </main>
  );
}
