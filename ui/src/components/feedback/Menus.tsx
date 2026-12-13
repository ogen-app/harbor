"use client";

import { useState } from "react";
import { CaretDownIcon, CheckIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/components/auth/AuthProvider";
import { cn } from "@/lib/utils";
import { Initials, Kbd } from "./bits";
import { MAX_TAGS, STATUS_LABEL, STATUS_MENU, cleanTag, trimDashes } from "./labels";
import { useAdmins } from "./useLookups";
import type { FeedbackStatus } from "./types";

// StatusMenu picks a status; while open, 1–6 pick the row with that key.
// Controlled so the S shortcut can open it.
export function StatusMenu({
  open,
  onOpenChange,
  current,
  onPick,
  trigger,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  current?: FeedbackStatus;
  onPick: (s: Exclude<FeedbackStatus, "new">) => void;
  trigger: React.ReactNode;
}) {
  const pick = (s: Exclude<FeedbackStatus, "new">) => {
    onOpenChange(false);
    onPick(s);
  };
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        sideOffset={6}
        className="min-w-64"
        onKeyDown={(e) => {
          const n = Number(e.key);
          if (Number.isInteger(n) && n >= 1 && n <= STATUS_MENU.length) {
            e.preventDefault();
            pick(STATUS_MENU[n - 1].status);
          }
        }}
      >
        <DropdownMenuLabel>Set status</DropdownMenuLabel>
        {STATUS_MENU.map((m, i) => (
          <DropdownMenuItem key={m.status} onClick={() => pick(m.status)}>
            <span className="flex size-4 items-center justify-center">
              {current === m.status && <CheckIcon className="size-4" />}
            </span>
            <span className="flex min-w-0 flex-col">
              <span>{STATUS_LABEL[m.status]}</span>
              {m.hint && <span className="text-xs text-tertiary-foreground">{m.hint}</span>}
            </span>
            <DropdownMenuShortcut>
              <Kbd>{i + 1}</Kbd>
            </DropdownMenuShortcut>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// AssignMenu picks an admin, yourself first, or clears the assignee.
export function AssignMenu({
  open,
  onOpenChange,
  current,
  onPick,
  trigger,
}: {
  open?: boolean;
  onOpenChange?: (o: boolean) => void;
  current?: string;
  onPick: (email: string) => void;
  trigger: React.ReactNode;
}) {
  const admins = useAdmins();
  const { user } = useAuth();
  const me = user?.email ?? "";
  const ordered = [...admins].sort((a, b) => (a.email === me ? -1 : b.email === me ? 1 : 0));
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={6} className="min-w-60">
        <DropdownMenuLabel>Assign to</DropdownMenuLabel>
        {ordered.map((a) => (
          <DropdownMenuItem key={a.email} onClick={() => onPick(a.email)}>
            <Initials email={a.email} name={a.name} className="size-5 text-[9px]" />
            <span className="min-w-0 flex-1 truncate">
              {a.name || a.email}
              {a.email === me && <span className="text-tertiary-foreground"> (you)</span>}
            </span>
            {current === a.email && <CheckIcon className="size-4" />}
          </DropdownMenuItem>
        ))}
        {ordered.length === 0 && me && (
          <DropdownMenuItem onClick={() => onPick(me)}>Me ({me})</DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => onPick("")} disabled={current === ""}>
          <Initials className="size-5" />
          Unassigned
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// TagPopover adds one tag; typed text is cleaned to [a-z0-9-] as you go.
export function TagPopover({
  open,
  onOpenChange,
  onAdd,
  trigger,
  suggestions = [],
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onAdd: (tag: string) => void;
  trigger: React.ReactNode;
  suggestions?: string[];
}) {
  const [text, setText] = useState("");
  const tag = trimDashes(cleanTag(text));
  const add = (t: string) => {
    if (!t) return;
    onAdd(t);
    setText("");
    onOpenChange(false);
  };
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            add(tag);
          }}
          className="space-y-2"
        >
          <Input
            autoFocus
            inputSize="sm"
            value={text}
            onChange={(e) => setText(cleanTag(e.target.value))}
            placeholder="tag, e.g. calendar"
            aria-label="Tag"
          />
          {suggestions.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {suggestions
                .filter((s) => s.includes(tag))
                .slice(0, 8)
                .map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => add(s)}
                    className="cursor-pointer rounded-[3px] border border-border px-1.5 py-0.5 text-xs text-secondary-foreground hover:text-foreground"
                  >
                    {s}
                  </button>
                ))}
            </div>
          )}
          <p className="text-xs text-tertiary-foreground">
            Lower-case letters, digits and dashes; at most {MAX_TAGS} per item.
          </p>
        </form>
      </PopoverContent>
    </Popover>
  );
}

// MenuButton is the outlined trigger the bulk bar and item header use.
export function MenuButton({
  children,
  shortcut,
  className,
  ...props
}: React.ComponentProps<"button"> & { shortcut?: string }) {
  return (
    <Button variant="outline" size="sm" className={cn("gap-1.5", className)} {...props}>
      {children}
      <CaretDownIcon className="size-3 text-tertiary-foreground" />
      {shortcut && <Kbd>{shortcut}</Kbd>}
    </Button>
  );
}
