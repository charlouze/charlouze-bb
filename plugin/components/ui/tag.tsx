import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

const TONES = {
  success: "bg-success/10 text-success-foreground",
  attention: "bg-surface-attention text-warning-text",
  neutral: "bg-secondary text-muted-foreground",
};

export function Tag({ tone, children }: { tone: keyof typeof TONES; children: ReactNode }) {
  return <span className={cn("rounded-full px-2 py-px text-xs font-medium", TONES[tone])}>{children}</span>;
}
