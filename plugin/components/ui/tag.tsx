import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

const TONES = {
  success: "bg-success/10 text-success-foreground",
  attention: "bg-surface-attention text-warning-text",
  inProgress: "bg-timeline-accent/10 text-muted-foreground",
  failure: "bg-destructive/6 text-muted-foreground",
  accent: "bg-timeline-accent text-primary-foreground",
  neutral: "bg-secondary text-muted-foreground",
};

export function Tag({ tone, className, children }: { tone: keyof typeof TONES; className?: string; children: ReactNode }) {
  return <span className={cn("rounded-full px-2 py-px text-xs font-medium", TONES[tone], className)}>{children}</span>;
}
