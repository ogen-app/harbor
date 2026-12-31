import { BlockNoteEditor } from "@blocknote/core";
import { describe, expect, it } from "vitest";
import type { Block } from "../types";
import { TEXT_COLORS } from "./email";
import { emailSchema, type EmailEditor } from "./schema";
import everyBlock from "./testdata/every_block.json";

// every_block.json is ogen's own fixture (src/infra/email/broadcast/testdata),
// a document holding every block type its Validate accepts. These tests load
// it into the editor and check what comes back out is the same document, in
// the shape ogen takes.

// OGEN_TYPES are the block types ogen's renderer knows (document.go's specs).
const OGEN_TYPES = [
  "paragraph",
  "quote",
  "heading",
  "bulletListItem",
  "numberedListItem",
  "image",
  "button",
  "releaseItem",
  "featureHighlight",
  "twoColumns",
  "promoCode",
  "event",
  "divider",
  "spacer",
];
const INLINE_TYPES = new Set(["paragraph", "quote", "heading", "bulletListItem", "numberedListItem"]);
const LIST_TYPES = new Set(["bulletListItem", "numberedListItem"]);
// Props in the fixture that ogen ignores and BlockNote's own image had.
const IGNORED_PROPS = new Set(["previewWidth"]);
const STYLES = new Set(["bold", "italic", "underline", "strike", "textColor"]);
const PALETTE = new Set<string>(TEXT_COLORS.map((c) => c.key));

function newEditor(): EmailEditor {
  return BlockNoteEditor.create({ schema: emailSchema }) as unknown as EmailEditor;
}

// roundTrip puts a document into the editor and reads it back as the JSON
// Harbor saves.
function roundTrip(doc: Block[]): Block[] {
  const editor = newEditor();
   
  editor.replaceBlocks(editor.document, doc as any);
  return JSON.parse(JSON.stringify(editor.document)) as Block[];
}

function expectSameBlocks(got: Block[], want: Block[], path = "") {
  expect(got.map((b) => b.type), `${path} types`).toEqual(want.map((b) => b.type));
  want.forEach((w, i) => {
    const g = got[i];
    const at = `${path}${w.type}(${w.id})`;
    for (const [k, v] of Object.entries(w.props ?? {})) {
      if (IGNORED_PROPS.has(k)) continue;
      expect(g.props?.[k], `${at}.props.${k}`).toEqual(v);
    }
    if (INLINE_TYPES.has(w.type)) {
      expect(normalizeInline(g.content), `${at}.content`).toEqual(normalizeInline(w.content));
    }
    expectSameBlocks(g.children ?? [], w.children ?? [], `${at} > `);
  });
}

// normalizeInline drops empty styles objects, which BlockNote and the fixture
// write differently and ogen reads the same.
function normalizeInline(content: unknown): unknown {
  if (!Array.isArray(content)) return content ?? [];
  return content.map((c) => {
    const { styles, content: inner, ...rest } = c as Record<string, unknown>;
    const out: Record<string, unknown> = { ...rest };
    if (styles && Object.keys(styles).length) out.styles = styles;
    if (inner !== undefined) out.content = normalizeInline(inner);
    return out;
  });
}

// checkOgenShape asserts the structural rules of ogen's validateBlock and
// checkInline, so a document the editor writes is one ogen accepts.
function checkOgenShape(blocks: Block[], path = "") {
  for (const b of blocks) {
    const at = `${path}${b.type}(${b.id})`;
    expect(OGEN_TYPES, `${at} type`).toContain(b.type);
    if (INLINE_TYPES.has(b.type)) {
      expect(Array.isArray(b.content ?? []), `${at} content`).toBe(true);
      for (const item of (b.content as Record<string, unknown>[] | undefined) ?? []) checkInline(item, at);
    } else {
      // ogen takes no content, null or exactly [] on a block that holds no text.
      expect(b.content === undefined || b.content === null || (Array.isArray(b.content) && b.content.length === 0), `${at} content`).toBe(true);
    }
    if (b.children?.length) {
      expect(LIST_TYPES.has(b.type), `${at} has children`).toBe(true);
      for (const c of b.children) expect(LIST_TYPES.has(c.type), `${at} child ${c.type}`).toBe(true);
      checkOgenShape(b.children, `${at} > `);
    }
  }
}

function checkInline(item: Record<string, unknown>, at: string) {
  expect(["text", "link", "field"], `${at} inline`).toContain(item.type);
  if (item.type === "field") {
    expect(["first_name", "workspace_name", "plan", "signup_date"], `${at} field`).toContain((item.props as Record<string, unknown>).name);
  }
  if (item.type === "link") {
    expect(typeof item.href, `${at} link href`).toBe("string");
    for (const c of item.content as Record<string, unknown>[]) {
      expect(c.type, `${at} link holds only text`).toBe("text");
      checkInline(c, at);
    }
  }
  const styles = (item.styles ?? {}) as Record<string, unknown>;
  for (const [k, v] of Object.entries(styles)) {
    expect(STYLES.has(k), `${at} style ${k}`).toBe(true);
    if (k === "textColor") expect(PALETTE.has(v as string), `${at} colour ${v}`).toBe(true);
  }
}

describe("emailSchema", () => {
  it("holds exactly the blocks ogen renders", () => {
    expect(Object.keys(emailSchema.blockSchema).sort()).toEqual([...OGEN_TYPES].sort());
    expect(Object.keys(emailSchema.inlineContentSchema).sort()).toEqual(["field", "link", "text"]);
    expect(Object.keys(emailSchema.styleSchema).sort()).toEqual([...STYLES].sort());
  });

  it("can't insert a block ogen doesn't render", () => {
    const editor = newEditor();
    for (const type of ["video", "audio", "file", "codeBlock", "table", "checkListItem", "toggleListItem"]) {
       
      expect(() => editor.insertBlocks([{ type } as any], editor.document[0], "after"), type).toThrow();
    }
  });

  it("keeps headings to levels 1–3", () => {
    expect(emailSchema.blockSchema.heading.propSchema.level.values).toEqual([1, 2, 3]);
  });

  it("round-trips ogen's every_block fixture", () => {
    const doc = everyBlock as Block[];
    expect(new Set(doc.map((b) => b.type))).toEqual(new Set(OGEN_TYPES));
    const out = roundTrip(doc);
    expectSameBlocks(out, doc);
    checkOgenShape(out);
  });

  // One block at a time, so a failure names the block type it's about.
  for (const block of everyBlock as Block[]) {
    it(`round-trips a ${block.type} (${block.id}) on its own`, () => {
      const out = roundTrip([block]);
      expectSameBlocks(out, [block]);
      checkOgenShape(out);
    });
  }

  it("fills in ogen's defaults for a new block of each custom type", () => {
    const editor = newEditor();
    const types = ["button", "releaseItem", "featureHighlight", "twoColumns", "promoCode", "event", "divider", "spacer", "image"] as const;
     
    editor.replaceBlocks(editor.document, types.map((type) => ({ type })) as any);
    const out = JSON.parse(JSON.stringify(editor.document)) as Block[];
    checkOgenShape(out);
    const props = Object.fromEntries(out.map((b) => [b.type, b.props ?? {}]));
    expect(props.button).toMatchObject({ variant: "filled", align: "left", fullWidthOnPhones: false });
    expect(props.featureHighlight).toMatchObject({ imagePosition: "top", buttonLabel: "Learn more" });
    expect(props.spacer).toMatchObject({ size: 32 });
    expect(props.divider).toMatchObject({ color: "rule" });
    expect(props.image).toMatchObject({ width: "full" });
    expect(props.event).toMatchObject({ timeZone: "UTC", buttonLabel: "Save a seat" });
    // An unset savedFrom stays out of the JSON, so only real copies count as
    // "used in".
    for (const b of out) expect(b.props, b.type).not.toHaveProperty("savedFrom");
  });

  it("keeps savedFrom on BlockNote's own blocks and on Ogen's", () => {
    const out = roundTrip([
      { type: "paragraph", props: { savedFrom: "sb1" }, content: [{ type: "text", text: "Thanks,", styles: {} }] },
      { type: "button", props: { label: "Open Ogen", href: "https://app.getogen.com", savedFrom: "sb2" } },
      { type: "heading", props: { level: 2, savedFrom: "sb3" }, content: [] },
    ]);
    expect(out.map((b) => b.props?.savedFrom)).toEqual(["sb1", "sb2", "sb3"]);
  });
});
