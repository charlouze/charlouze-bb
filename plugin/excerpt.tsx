// L'extrait d'un élément : son fichier, ses lignes, et chaque note à la place que lui donne le lecteur.
import { Markdown } from "@get-bb/plugin-sdk/app";
import type { DiffLine, ExcerptRow, Note } from "./guided-review/reader";
import { cn } from "@/lib/utils";

const MONO_CLASS = "font-mono text-[11px] leading-[18px]";

export function Excerpt({ location, rows }: { location: string | null; rows: ExcerptRow[] }) {
  const numbered = rows.some((row) => row.row === "line" && row.number !== null);
  return (
    <div className="flex flex-col overflow-hidden rounded-md border border-border">
      {location !== null && (
        <div className={cn(MONO_CLASS, "bg-surface-recessed-solid px-2.5 py-1 break-words text-muted-foreground")}>{location}</div>
      )}
      {rows.map((row, index) =>
        row.row === "line" ? <Line key={index} line={row} numbered={numbered} /> : <NoteUnderLine key={index} note={row} />,
      )}
    </div>
  );
}

// Le signe double toujours la couleur : elle ne dit rien seule.
const LINE_LOOKS: Record<DiffLine["kind"], { sign: string; lineClass: string; signClass: string }> = {
  added: { sign: "+", lineClass: "bg-success/10", signClass: "text-success-foreground" },
  removed: { sign: "-", lineClass: "bg-destructive/6", signClass: "text-destructive-text" },
  context: { sign: " ", lineClass: "", signClass: "text-muted-foreground" },
};

/** Une ligne ; `numbered` réserve la place des numéros quand l'extrait en donne. */
function Line({ line: { kind, number, text }, numbered }: { line: DiffLine; numbered: boolean }) {
  const { sign, lineClass, signClass } = LINE_LOOKS[kind];
  return (
    <div className={cn("flex gap-2 py-px pr-2.5", !numbered && "pl-2.5", MONO_CLASS, lineClass)}>
      {numbered && <span className={cn("w-[34px] shrink-0 text-right", signClass)}>{number}</span>}
      <span className={cn("w-2 shrink-0 whitespace-pre", signClass)}>{sign}</span>
      <span className="min-w-0 flex-1 break-words whitespace-pre-wrap">{text}</span>
    </div>
  );
}

function NoteUnderLine({ note: { lines, parts } }: { note: Note }) {
  return (
    <div className="flex gap-2 bg-timeline-accent/10 px-2.5 py-1.5">
      <span className={cn("min-w-12 shrink-0 text-timeline-accent", MONO_CLASS)}>{lines}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        {parts.map((part, index) =>
          part.kind === "text" ? (
            <Markdown
              key={index}
              content={part.text}
              className="text-xs leading-(--text-xs--line-height) [&>:first-child]:!mt-0 [&>:last-child]:!mb-0"
            />
          ) : (
            <div key={index}>
              {part.lines.map((line, lineIndex) => (
                <Line key={lineIndex} line={line} numbered={false} />
              ))}
            </div>
          ),
        )}
      </div>
    </div>
  );
}
