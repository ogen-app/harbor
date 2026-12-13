import { cn } from "@/lib/utils";
import { STATE_LABEL, STATE_TONE } from "./api";

// StatePill is a Linear issue's workflow state, tinted by its type.
export function StatePill({ type, name, className }: { type: string; name?: string; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] leading-4 font-semibold whitespace-nowrap",
        STATE_TONE[type] ?? STATE_TONE.backlog,
        className,
      )}
    >
      {name || STATE_LABEL[type] || type}
    </span>
  );
}
