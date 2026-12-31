"use client";

import { createContext, useContext, useRef, useState } from "react";
import { Zalando_Sans, Zalando_Sans_Expanded } from "next/font/google";
import { filterSuggestionItems, insertOrUpdateBlockForSlashMenu, SideMenuExtension } from "@blocknote/core/extensions";
import {
  AddBlockButton,
  BasicTextStyleButton,
  BlockTypeSelect,
  CreateLinkButton,
  DragHandleButton,
  DragHandleMenu,
  FormattingToolbar,
  FormattingToolbarController,
  RemoveBlockItem,
  SideMenu,
  SideMenuController,
  SuggestionMenuController,
  useActiveStyles,
  useBlockNoteEditor,
  useComponentsContext,
  useCreateBlockNote,
  useExtensionState,
  usePortalElement,
  type DefaultReactSuggestionItem,
  type SideMenuProps,
} from "@blocknote/react";
import { BlockNoteView } from "@blocknote/shadcn";
import "@blocknote/shadcn/style.css";
import {
  BracketsCurlyIcon,
  ListBulletsIcon,
  ListNumbersIcon,
  QuotesIcon,
  TextHOneIcon,
  TextHThreeIcon,
  TextHTwoIcon,
  TextTIcon,
} from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { uploadImage } from "../api";
import type { Block, SavedBlock } from "../types";
import { copySaved, IMAGE_ITEM, insertBlocks, LIBRARY_MIME, OGEN_ITEMS, savedSummary, type LibraryDrag } from "./catalog";
import { FIELDS, TEXT_COLORS } from "./email";
import { checkImageFile } from "./ImageBlock";
import { emailSchema, type EmailEditor as Editor } from "./schema";
import "./email-editor.css";

const emailFont = Zalando_Sans({ subsets: ["latin"], variable: "--font-email" });
const emailDisplay = Zalando_Sans_Expanded({ subsets: ["latin"], weight: ["700"], variable: "--font-email-display" });

// useEmailEditor makes the editor for a document. Files dropped or pasted
// into it upload to the image library, as the image block's own picker does.
export function useEmailEditor(initial: Block[] | undefined): Editor {
  return useCreateBlockNote(
    {
      schema: emailSchema,
       
      initialContent: initial && initial.length > 0 ? (initial as any) : undefined,
      uploadFile: async (file: File) => {
        const bad = checkImageFile(file);
        if (bad) throw new Error(bad);
        const img = await uploadImage(file);
        return { props: { url: img.url, alt: img.alt, name: "" } };
      },
    },
    [],
  ) as unknown as Editor;
}

interface Actions {
  savedBlocks: SavedBlock[];
  onSaveAsBlock: (blocks: Block[]) => void;
}

const ActionsContext = createContext<Actions>({ savedBlocks: [], onSaveAsBlock: () => {} });

// EmailEditor is the email written in place: the layout's locked header,
// the document at the email's 600 px, and the locked footer.
export function EmailEditor({
  editor,
  editable,
  onChange,
  savedBlocks,
  onSaveAsBlock,
  footerTopic,
}: {
  editor: Editor;
  editable: boolean;
  onChange: () => void;
  savedBlocks: SavedBlock[];
  onSaveAsBlock: (blocks: Block[]) => void;
  footerTopic: string;
}) {
  const getItems = async (query: string): Promise<DefaultReactSuggestionItem[]> =>
    filterSuggestionItems([...ogenItems(editor), ...savedItems(editor, savedBlocks), ...basicItems(editor)], query);

  return (
    <ActionsContext.Provider value={{ savedBlocks, onSaveAsBlock }}>
      <div className={cn("email-canvas mx-auto w-[600px] max-w-full", emailFont.variable, emailDisplay.variable)}>
        <div className="flex items-center justify-between px-[57px] pt-2 pb-5">
          <span className="text-[22px] font-bold tracking-tight text-[#151515]" style={{ fontFamily: "var(--email-display)" }}>
            Ogen
          </span>
          <span className="text-[11px] text-tertiary-foreground">Header from the layout</span>
        </div>
        <DropZone editor={editor} savedBlocks={savedBlocks} enabled={editable}>
          <div className="email-card min-h-[420px] px-[56px] py-8">
            <BlockNoteView
              editor={editor}
              editable={editable}
              theme="light"
              slashMenu={false}
              formattingToolbar={false}
              sideMenu={false}
              filePanel={false}
              tableHandles={false}
              emojiPicker={false}
              onChange={onChange}
            >
              <SuggestionMenuController triggerCharacter="/" getItems={getItems} />
              <FormattingToolbarController formattingToolbar={EmailToolbar} />
              <SideMenuController sideMenu={EmailSideMenu} />
            </BlockNoteView>
          </div>
        </DropZone>
        <div className="px-[57px] pt-4 pb-2 text-[12px] leading-5 text-[#8b857c]" style={{ fontFamily: "var(--email-font)" }}>
          <p className="text-[11px] text-tertiary-foreground" style={{ fontFamily: "var(--font-sans)" }}>
            Footer from the layout
          </p>
          <p>
            You get this because you’re subscribed to <strong className="text-[#57534d]">{footerTopic || "the topic it’s sent as"}</strong>.
          </p>
          <p>
            <span className="underline">Manage email preferences</span> · <span className="underline">Unsubscribe</span>
          </p>
        </div>
      </div>
    </ActionsContext.Provider>
  );
}

// ── the / menu ───────────────────────────────────────────────────────────────

function ogenItems(editor: Editor): DefaultReactSuggestionItem[] {
  return OGEN_ITEMS.map((i) => ({
    title: i.title,
    subtext: i.subtext,
    icon: i.icon,
    group: "Ogen blocks",
    aliases: [i.type],
    onItemClick: () => insertBlocks(editor, [{ type: i.type }]),
  }));
}

function savedItems(editor: Editor, saved: SavedBlock[]): DefaultReactSuggestionItem[] {
  return saved.map((s) => ({
    title: s.name,
    subtext: `${savedSummary(s)} · ${s.blocks.length} ${s.blocks.length === 1 ? "block" : "blocks"}`,
    icon: <BookmarkGlyph />,
    group: "Saved blocks",
    aliases: ["saved"],
    onItemClick: () => insertBlocks(editor, copySaved(s)),
  }));
}

function BookmarkGlyph() {
  return (
    <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
      <path d="M4 2.5h8v11l-4-2.5-4 2.5z" strokeLinejoin="round" />
    </svg>
  );
}

function basicItems(editor: Editor): DefaultReactSuggestionItem[] {
  const icon = "size-4";
   
  const set = (block: any) => () => insertOrUpdateBlockForSlashMenu(editor, block);
  return [
    { title: "Heading 1", subtext: "Large section title", icon: <TextHOneIcon className={icon} />, aliases: ["h1", "title"], onItemClick: set({ type: "heading", props: { level: 1 } }) },
    { title: "Heading 2", subtext: "Section title", icon: <TextHTwoIcon className={icon} />, aliases: ["h2"], onItemClick: set({ type: "heading", props: { level: 2 } }) },
    { title: "Heading 3", subtext: "Small title", icon: <TextHThreeIcon className={icon} />, aliases: ["h3"], onItemClick: set({ type: "heading", props: { level: 3 } }) },
    { title: "Paragraph", subtext: "Plain text", icon: <TextTIcon className={icon} />, aliases: ["p", "text"], onItemClick: set({ type: "paragraph" }) },
    { title: "Bullet list", subtext: "A list with bullets", icon: <ListBulletsIcon className={icon} />, aliases: ["ul", "list"], onItemClick: set({ type: "bulletListItem" }) },
    { title: "Numbered list", subtext: "A numbered list", icon: <ListNumbersIcon className={icon} />, aliases: ["ol"], onItemClick: set({ type: "numberedListItem" }) },
    { title: "Quote", subtext: "A quotation", icon: <QuotesIcon className={icon} />, aliases: ["blockquote"], onItemClick: set({ type: "quote" }) },
    { title: IMAGE_ITEM.title, subtext: IMAGE_ITEM.subtext, icon: IMAGE_ITEM.icon, aliases: ["img", "picture"], onItemClick: () => insertBlocks(editor, [{ type: "image" }]) },
  ].map((i) => ({ ...i, group: "Basic" }));
}

// ── formatting toolbar ───────────────────────────────────────────────────────

// EmailToolbar is BlockNote's selection toolbar cut to what email supports:
// the block type, bold, italic, underline, strike, a link, a brand colour,
// and Field.
function EmailToolbar() {
  return (
    <FormattingToolbar>
      <BlockTypeSelect key="blockType" />
      <BasicTextStyleButton basicTextStyle="bold" key="bold" />
      <BasicTextStyleButton basicTextStyle="italic" key="italic" />
      <BasicTextStyleButton basicTextStyle="underline" key="underline" />
      <BasicTextStyleButton basicTextStyle="strike" key="strike" />
      <CreateLinkButton key="link" />
      <BrandColorButton key="color" />
      <FieldButton key="field" />
    </FormattingToolbar>
  );
}

function BrandColorButton() {
  const C = useComponentsContext()!;
  const editor = useBlockNoteEditor(emailSchema);
  const styles = useActiveStyles(editor);
  const portal = usePortalElement();
  const current = (styles.textColor as string | undefined) ?? "default";
  const hex = TEXT_COLORS.find((c) => c.key === current)?.hex || "var(--email-body)";
  return (
    <C.Generic.Menu.Root portalElement={portal}>
      <C.Generic.Menu.Trigger>
        <C.FormattingToolbar.Button
          className="bn-button"
          label="Colour"
          mainTooltip="Brand colour"
          icon={<span className="block size-3.5 rounded-[2px] border border-black/10" style={{ background: hex }} />}
        />
      </C.Generic.Menu.Trigger>
      <C.Generic.Menu.Dropdown className="bn-menu-dropdown">
        {TEXT_COLORS.map((c) => (
          <C.Generic.Menu.Item
            key={c.key}
            className="bn-menu-item"
            checked={current === c.key}
            icon={<span className="block size-3.5 rounded-[2px] border border-black/10" style={{ background: c.hex || "transparent" }} />}
            onClick={() => {
              if (c.key === "default") editor.removeStyles({ textColor: current });
              else editor.addStyles({ textColor: c.key });
              editor.focus();
            }}
          >
            {c.label}
          </C.Generic.Menu.Item>
        ))}
      </C.Generic.Menu.Dropdown>
    </C.Generic.Menu.Root>
  );
}

function FieldButton() {
  const C = useComponentsContext()!;
  const editor = useBlockNoteEditor(emailSchema);
  const portal = usePortalElement();
  return (
    <C.Generic.Menu.Root portalElement={portal}>
      <C.Generic.Menu.Trigger>
        <C.FormattingToolbar.Button className="bn-button" label="Field" mainTooltip="Insert a personal field" icon={<BracketsCurlyIcon className="size-4" />}>
          Field
        </C.FormattingToolbar.Button>
      </C.Generic.Menu.Trigger>
      <C.Generic.Menu.Dropdown className="bn-menu-dropdown min-w-80">
        <C.Generic.Menu.Label className="bn-menu-label">Insert a personal field</C.Generic.Menu.Label>
        {FIELDS.map((f) => (
          <C.Generic.Menu.Item
            key={f.name}
            className="bn-menu-item"
            onClick={() => {
              editor.insertInlineContent([{ type: "field", props: { name: f.name, fallback: f.fallback } }, " "]);
              editor.focus();
            }}
          >
            <span className="flex w-full items-baseline justify-between gap-4">
              {f.label}
              <span className="text-[11px] whitespace-nowrap text-muted-foreground">{f.fallback ? `if missing: “${f.fallback}”` : f.hint}</span>
            </span>
          </C.Generic.Menu.Item>
        ))}
      </C.Generic.Menu.Dropdown>
    </C.Generic.Menu.Root>
  );
}

// ── side menu ────────────────────────────────────────────────────────────────

function EmailSideMenu(props: SideMenuProps) {
  return (
    <SideMenu {...props}>
      <AddBlockButton />
      <DragHandleButton {...props} dragHandleMenu={EmailDragMenu} />
    </SideMenu>
  );
}

function EmailDragMenu() {
  return (
    <DragHandleMenu>
      <RemoveBlockItem>Delete</RemoveBlockItem>
      <SaveAsBlockItem />
    </DragHandleMenu>
  );
}

// SaveAsBlockItem saves the selected blocks, or the block the handle is on,
// as a saved block.
function SaveAsBlockItem() {
  const C = useComponentsContext()!;
  const editor = useBlockNoteEditor(emailSchema);
  const { onSaveAsBlock } = useContext(ActionsContext);
  const blockId = useExtensionState(SideMenuExtension, { editor, selector: (s) => s?.blockId });
  if (!blockId) return null;
  return (
    <C.Generic.Menu.Item
      className="bn-menu-item"
      onClick={() => {
        const selected = editor.getSelection()?.blocks;
        const blocks = selected && selected.some((b) => b.id === blockId) ? selected : [editor.getBlock(blockId)].filter(Boolean);
        onSaveAsBlock(JSON.parse(JSON.stringify(blocks)) as Block[]);
      }}
    >
      Save as block
    </C.Generic.Menu.Item>
  );
}

// ── drops from the library ───────────────────────────────────────────────────

// DropZone takes blocks dragged from the library and inserts them where
// they're dropped: before or after the block under the pointer.
function DropZone({
  editor,
  savedBlocks,
  enabled,
  children,
}: {
  editor: Editor;
  savedBlocks: SavedBlock[];
  enabled: boolean;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [line, setLine] = useState<number | null>(null);

  const target = (e: React.DragEvent): { id: string; placement: "before" | "after"; y: number } | null => {
    const root = ref.current;
    if (!root) return null;
    const blocks = Array.from(root.querySelectorAll<HTMLElement>(".bn-block-outer[data-id]")).filter(
      (el) => !el.parentElement?.closest(".bn-block-outer"),
    );
    if (blocks.length === 0) return null;
    const top = root.getBoundingClientRect().top;
    for (const el of blocks) {
      const r = el.getBoundingClientRect();
      if (e.clientY < r.top + r.height / 2) return { id: el.dataset.id!, placement: "before", y: r.top - top };
    }
    const last = blocks[blocks.length - 1];
    return { id: last.dataset.id!, placement: "after", y: last.getBoundingClientRect().bottom - top };
  };

  const ours = (e: React.DragEvent) => enabled && e.dataTransfer.types.includes(LIBRARY_MIME);

  return (
    <div
      ref={ref}
      className="relative"
      onDragOverCapture={(e) => {
        if (!ours(e)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "copy";
        setLine(target(e)?.y ?? null);
      }}
      onDragLeave={(e) => {
        if (!ref.current?.contains(e.relatedTarget as Node)) setLine(null);
      }}
      onDropCapture={(e) => {
        if (!ours(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setLine(null);
        const t = target(e);
        let drag: LibraryDrag;
        try {
          drag = JSON.parse(e.dataTransfer.getData(LIBRARY_MIME)) as LibraryDrag;
        } catch {
          return;
        }
        const blocks = libraryBlocks(drag, savedBlocks);
        if (blocks.length) insertBlocks(editor, blocks, t?.id, t?.placement);
      }}
    >
      {children}
      {line !== null && <div className="pointer-events-none absolute inset-x-[56px] h-0.5 bg-[oklch(0.55_0.17_258)]" style={{ top: line }} />}
    </div>
  );
}

// libraryBlocks is what a library item inserts.
export function libraryBlocks(drag: LibraryDrag, saved: SavedBlock[]): Block[] {
  switch (drag.kind) {
    case "block":
      return [{ type: drag.type }];
    case "image":
      return [{ type: "image", props: { url: drag.url, alt: drag.alt } }];
    case "saved": {
      const s = saved.find((b) => b.id === drag.id);
      return s ? copySaved(s) : [];
    }
  }
}
