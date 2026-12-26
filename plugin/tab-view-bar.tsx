// La barre des vues de l'onglet Grilling : des onglets au sens d'ARIA, que les flèches parcourent.
import type { KeyboardEvent } from "react";
import { cn } from "@/lib/utils";

export interface TabView<Id extends string> {
  id: Id;
  label: string;
  count: number;
}

export const tabElementId = (prefix: string, id: string) => `${prefix}-tab-${id}`;
export const viewPanelElementId = (prefix: string, id: string) => `${prefix}-panel-${id}`;

/** `prefix` ouvre les identifiants des onglets et de leurs panneaux, que chacun nomme chez l'autre. */
export function TabViewBar<Id extends string>({
  prefix,
  tabs,
  selected,
  onSelect,
}: {
  prefix: string;
  tabs: TabView<Id>[];
  selected: Id;
  onSelect: (id: Id) => void;
}) {
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = tabs[(tabs.findIndex(({ id }) => id === selected) + step + tabs.length) % tabs.length]!;
    onSelect(next.id);
    document.getElementById(tabElementId(prefix, next.id))?.focus();
  };
  return (
    <div role="tablist" aria-label="Vues du grilling" onKeyDown={onKeyDown} className="flex shrink-0 gap-0.5 overflow-x-auto rounded-lg bg-secondary p-[3px]">
      {tabs.map(({ id, label, count }) => (
        <button
          key={id}
          type="button"
          role="tab"
          id={tabElementId(prefix, id)}
          aria-controls={viewPanelElementId(prefix, id)}
          aria-selected={id === selected}
          tabIndex={id === selected ? 0 : -1}
          onClick={() => onSelect(id)}
          className={cn(
            "flex-1 cursor-pointer rounded-md px-0.5 py-1.5 text-xs leading-(--text-xs--line-height) font-medium whitespace-nowrap focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
            id === selected ? "bg-card text-foreground shadow-[0_1px_3px_rgb(0_0_0/0.15)]" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {label} <span className="font-normal text-muted-foreground">{count}</span>
        </button>
      ))}
    </div>
  );
}
