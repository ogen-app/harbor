"use client";

import { useSyncExternalStore } from "react";
import { WarningCircleIcon } from "@phosphor-icons/react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

// Which block's settings are open lives outside the blocks, so it survives the
// block re-rendering on every prop change and can be opened for a block just
// inserted.
let openId: string | null = null;
const listeners = new Set<() => void>();

export const blockSettings = {
  open(id: string) {
    openId = id;
    listeners.forEach((l) => l());
  },
  close() {
    openId = null;
    listeners.forEach((l) => l());
  },
};

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

function useOpenId() {
  return useSyncExternalStore(
    subscribe,
    () => openId,
    () => null,
  );
}

export type SettingsField =
  | { kind: "text" | "textarea" | "link" | "image" | "date" | "datetime"; prop: string; label: string; hint?: string; placeholder?: string }
  | { kind: "segmented"; prop: string; label: string; options: { key: string; label: string }[] }
  | { kind: "switch"; prop: string; label: string }
  | { kind: "timezone"; prop: string; label: string }
  | { kind: "section"; label: string };

type Props = Record<string, unknown>;

// BlockFrame wraps a custom block's email rendering: clicking it opens its
// settings, and what ogen would refuse shows as a note under it (in the
// editor only; it isn't part of the email).
export function BlockFrame({
  id,
  title,
  editable,
  props,
  fields,
  problems,
  onChange,
  children,
  extra,
}: {
  id: string;
  title: string;
  editable: boolean;
  props: Props;
  fields: SettingsField[];
  problems: string[];
  onChange: (patch: Props) => void;
  children: React.ReactNode;
  extra?: React.ReactNode;
}) {
  const open = useOpenId() === id && editable;
  return (
    <Popover open={open} onOpenChange={(o) => (o ? blockSettings.open(id) : blockSettings.close())}>
      <PopoverAnchor asChild>
        <div
          className={cn("email-block relative w-full", editable && "cursor-pointer", open && "email-block-open")}
          {...(editable && {
            role: "button",
            tabIndex: 0,
            "aria-label": `${title} settings`,
            "aria-expanded": open,
            onClick: () => blockSettings.open(id),
            onKeyDown: (e: React.KeyboardEvent) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                e.stopPropagation();
                blockSettings.open(id);
              }
            },
          })}
        >
          {children}
          {problems.length > 0 && (
            <p className="email-block-note" contentEditable={false}>
              <WarningCircleIcon className="size-3.5 shrink-0" weight="bold" />
              {problems.join(" · ")}
            </p>
          )}
        </div>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        side="bottom"
        className="max-h-[min(70vh,560px)] w-80 overflow-y-auto"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <p className="mb-3 text-[13px] font-semibold">{title}</p>
        <SettingsForm props={props} fields={fields} onChange={onChange} />
        {extra}
      </PopoverContent>
    </Popover>
  );
}

let zones: string[] | null = null;
function timeZones(): string[] {
  if (!zones) {
    try {
      zones = Intl.supportedValuesOf("timeZone");
    } catch {
      zones = ["UTC", "Europe/Kyiv", "Europe/Berlin", "Europe/London", "America/New_York"];
    }
  }
  return zones;
}

export function SettingsForm({ props, fields, onChange }: { props: Props; fields: SettingsField[]; onChange: (patch: Props) => void }) {
  return (
    <div className="flex flex-col gap-3">
      {fields.map((f, i) => {
        if (f.kind === "section") {
          return (
            <p key={i} className="-mb-1 pt-1 text-[11px] font-semibold tracking-wide text-tertiary-foreground uppercase">
              {f.label}
            </p>
          );
        }
        const fieldId = `bs-${f.prop}`;
        const value = props[f.prop];
        if (f.kind === "switch") {
          return (
            <label key={f.prop} className="flex items-center gap-3 text-[13px]">
              <Switch checked={value === true} onChange={(v) => onChange({ [f.prop]: v })} label={f.label} />
              {f.label}
            </label>
          );
        }
        if (f.kind === "segmented") {
          return (
            <div key={f.prop} className="flex flex-col gap-1.5">
              <Label>{f.label}</Label>
              <Segmented
                label={f.label}
                options={f.options}
                value={String(value ?? f.options[0].key)}
                onChange={(v) => onChange({ [f.prop]: typeof value === "number" ? Number(v) : v })}
                className="self-start"
              />
            </div>
          );
        }
        if (f.kind === "timezone") {
          return (
            <div key={f.prop} className="flex flex-col gap-1.5">
              <Label htmlFor={fieldId}>{f.label}</Label>
              <select
                id={fieldId}
                value={String(value || "UTC")}
                onChange={(e) => onChange({ [f.prop]: e.target.value })}
                className="h-9 border-b border-quaternary bg-input px-3 text-[13px] outline-none focus:border-foreground"
              >
                {timeZones().map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </select>
            </div>
          );
        }
        const str = typeof value === "string" ? value : value == null ? "" : String(value);
        return (
          <div key={f.prop} className="flex flex-col gap-1.5">
            <Label htmlFor={fieldId}>{f.label}</Label>
            {f.kind === "textarea" ? (
              <Textarea id={fieldId} rows={3} value={str} placeholder={f.placeholder} onChange={(e) => onChange({ [f.prop]: e.target.value })} />
            ) : (
              <Input
                id={fieldId}
                inputSize="sm"
                type={f.kind === "date" ? "date" : f.kind === "datetime" ? "datetime-local" : f.kind === "link" || f.kind === "image" ? "url" : "text"}
                value={str}
                placeholder={f.placeholder ?? (f.kind === "link" ? "https://" : f.kind === "image" ? "https:// address of the image" : undefined)}
                onChange={(e) => onChange({ [f.prop]: e.target.value })}
              />
            )}
            {f.hint && <p className="text-[12px] leading-4 text-tertiary-foreground">{f.hint}</p>}
          </div>
        );
      })}
    </div>
  );
}
