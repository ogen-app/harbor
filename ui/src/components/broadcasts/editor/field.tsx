"use client";

import { useState } from "react";
import { createReactInlineContentSpec } from "@blocknote/react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { FIELDS, fieldLabel } from "./email";

// field is a personal field inside the text: ogen fills it per contact, or
// shows the fallback when the contact has no value.
export const fieldInline = createReactInlineContentSpec(
  {
    type: "field",
    propSchema: {
      name: { default: "first_name", values: FIELDS.map((f) => f.name) },
      fallback: { default: "" },
    },
    content: "none",
  },
  {
    render: ({ inlineContent, updateInlineContent, editor }) => (
      <FieldChip
        name={inlineContent.props.name}
        fallback={inlineContent.props.fallback}
        editable={editor.isEditable}
        onChange={(props) => updateInlineContent({ type: "field", props: { ...inlineContent.props, ...props } })}
      />
    ),
  },
);

function FieldChip({
  name,
  fallback,
  editable,
  onChange,
}: {
  name: string;
  fallback: string;
  editable: boolean;
  onChange: (p: { name?: (typeof FIELDS)[number]["name"]; fallback?: string }) => void;
}) {
  const [open, setOpen] = useState(false);
  const chip = (
    <span
      className={cn("email-field", editable && "cursor-pointer")}
      title={fallback ? `If missing: “${fallback}”` : "No fallback: left empty when missing"}
    >
      {fieldLabel(name)}
    </span>
  );
  if (!editable) return chip;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{chip}</PopoverTrigger>
      <PopoverContent align="start" className="w-72" onOpenAutoFocus={(e) => e.preventDefault()} onKeyDown={(e) => e.stopPropagation()}>
        <FieldForm name={name} fallback={fallback} onChange={onChange} />
      </PopoverContent>
    </Popover>
  );
}

// FieldForm picks a field and its fallback. The toolbar's Field menu uses it
// to insert one.
export function FieldForm({
  name,
  fallback,
  onChange,
  onPick,
}: {
  name?: string;
  fallback: string;
  onChange: (p: { name?: (typeof FIELDS)[number]["name"]; fallback?: string }) => void;
  onPick?: (name: (typeof FIELDS)[number]["name"]) => void;
}) {
  const current = FIELDS.find((f) => f.name === name);
  return (
    <div className="flex flex-col gap-1">
      <p className="mb-1 text-[13px] font-semibold">{onPick ? "Insert a personal field" : "Personal field"}</p>
      {FIELDS.map((f) => (
        <button
          key={f.name}
          type="button"
          onClick={() => (onPick ? onPick(f.name) : onChange({ name: f.name }))}
          className={cn(
            "flex cursor-pointer items-baseline justify-between gap-3 px-2 py-1.5 text-left text-[13px] outline-none hover:bg-secondary focus-visible:bg-secondary",
            f.name === name && "bg-secondary",
          )}
        >
          <span>{f.label}</span>
          <span className="text-[12px] text-tertiary-foreground">{f.hint}</span>
        </button>
      ))}
      {current && (
        <div className="mt-2 flex flex-col gap-1.5 border-t border-border pt-3">
          <Label htmlFor="field-fallback">Fallback for {current.label}</Label>
          <Input id="field-fallback" inputSize="sm" value={fallback} onChange={(e) => onChange({ fallback: e.target.value })} />
          <p className="text-[12px] text-tertiary-foreground">Shown when a contact has no {current.label.toLowerCase()}.</p>
        </div>
      )}
    </div>
  );
}
