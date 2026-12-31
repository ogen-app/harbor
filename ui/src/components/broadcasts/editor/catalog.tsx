"use client";

import {
  CalendarBlankIcon,
  ColumnsIcon,
  ImageSquareIcon,
  MinusIcon,
  RectangleIcon,
  ArrowsOutLineVerticalIcon,
  StarIcon,
  TagIcon,
  PresentationIcon,
} from "@phosphor-icons/react";
import type { Block, SavedBlock } from "../types";
import { blockSettings } from "./settings";
import type { EmailEditor } from "./schema";

// The blocks the / menu and the library offer, in that order.
export interface CatalogItem {
  type: string;
  title: string;
  subtext: string;
  icon: React.JSX.Element;
}

const icon = "size-4";

export const OGEN_ITEMS: CatalogItem[] = [
  { type: "button", title: "Button", subtext: "A link styled as a button", icon: <RectangleIcon className={icon} /> },
  { type: "releaseItem", title: "Release item", subtext: "Label, title, text and a link", icon: <StarIcon className={icon} /> },
  { type: "featureHighlight", title: "Feature highlight", subtext: "Image, title, text and a button", icon: <PresentationIcon className={icon} /> },
  { type: "twoColumns", title: "Two columns", subtext: "Two short items; they stack on phones", icon: <ColumnsIcon className={icon} /> },
  { type: "promoCode", title: "Promo code", subtext: "A code people copy, with an expiry date", icon: <TagIcon className={icon} /> },
  { type: "event", title: "Event", subtext: "Date, time, place and a sign-up button", icon: <CalendarBlankIcon className={icon} /> },
  { type: "divider", title: "Divider", subtext: "A thin rule between blocks", icon: <MinusIcon className={icon} /> },
  { type: "spacer", title: "Spacer", subtext: "Empty space of 16, 32 or 48 px", icon: <ArrowsOutLineVerticalIcon className={icon} /> },
];

export const IMAGE_ITEM: CatalogItem = {
  type: "image",
  title: "Image",
  subtext: "Upload or pick from the library",
  icon: <ImageSquareIcon className={icon} />,
};

// savedSummary names what a saved block holds: "Feature highlight + Button".
export function savedSummary(s: SavedBlock): string {
  const names = s.blocks.map((b) => typeName(b.type));
  const unique = names.filter((n, i) => names.indexOf(n) === i);
  return unique.length ? unique.join(" + ") : "Empty";
}

const TYPE_NAMES: Record<string, string> = {
  paragraph: "Text",
  heading: "Heading",
  bulletListItem: "List",
  numberedListItem: "List",
  quote: "Quote",
  image: "Image",
  ...Object.fromEntries(OGEN_ITEMS.map((i) => [i.type, i.title])),
};

export function typeName(type: string): string {
  return TYPE_NAMES[type] ?? type;
}

// LIBRARY_MIME marks a drag from the library panel, so the editor can tell it
// from a file or text drop.
export const LIBRARY_MIME = "application/x-harbor-email-block";

// LibraryDrag is what a drag from the library carries.
export type LibraryDrag = { kind: "block"; type: string } | { kind: "saved"; id: string } | { kind: "image"; url: string; alt: string };

// copySaved makes the blocks of a saved block ready to insert: fresh ids, and
// savedFrom on the first block so the saved block can count where it's used.
export function copySaved(s: SavedBlock): Block[] {
  const strip = (b: Block): Block => {
    const { id: _id, children, ...rest } = b;
    void _id;
    return { ...rest, props: { ...(rest.props ?? {}) }, children: (children ?? []).map(strip) };
  };
  const blocks = s.blocks.map(strip);
  for (const b of blocks) delete b.props?.savedFrom;
  if (blocks[0]) blocks[0].props = { ...blocks[0].props, savedFrom: s.id };
  return blocks;
}

// forSaving is a selection as a saved block holds it: without the savedFrom
// of a copy it may itself contain.
export function forSaving(blocks: Block[]): Block[] {
  const clean = (b: Block): Block => {
    const props = { ...(b.props ?? {}) };
    delete props.savedFrom;
    return { ...b, props, children: (b.children ?? []).map(clean) };
  };
  return blocks.map(clean);
}

// isEmptyParagraph says whether a block is a paragraph with no text in it,
// such as the line a / command was typed on, once the menu clears it.
function isEmptyParagraph(b: { type: string; content?: unknown; children?: unknown[] }): boolean {
  if (b.type !== "paragraph" || b.children?.length || !Array.isArray(b.content)) return false;
  return b.content.every((c: { type?: string; text?: string }) => c.type === "text" && !c.text);
}

// insertBlocks puts blocks next to `ref` (the block at the cursor when none
// is given), replacing it when it's an empty paragraph. The first Ogen block
// inserted opens its settings.
export function insertBlocks(editor: EmailEditor, blocks: Block[], ref?: string, placement: "before" | "after" = "after") {
  if (blocks.length === 0) return;
  const target = ref ? editor.getBlock(ref) : editor.getTextCursorPosition().block;
  if (!target) return;
   
  const partial = blocks as any;
  const inserted =
    !ref && isEmptyParagraph(target)
      ? editor.replaceBlocks([target], partial).insertedBlocks
      : editor.insertBlocks(partial, target, placement);
  const first = inserted[0];
  if (!first) return;
  if (OGEN_ITEMS.some((i) => i.type === first.type) && blocks.length === 1) {
    blockSettings.open(first.id);
  } else if (first.type === "paragraph" || first.type === "heading") {
    editor.setTextCursorPosition(first, "end");
  }
}
