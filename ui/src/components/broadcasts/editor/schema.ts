import {
  BlockNoteSchema,
  createHeadingBlockSpec,
  defaultBlockSpecs,
  defaultInlineContentSpecs,
  defaultStyleSpecs,
  type BlockNoteEditor,
} from "@blocknote/core";
import {
  buttonBlock,
  dividerBlock,
  eventBlock,
  featureHighlightBlock,
  imageBlock,
  promoCodeBlock,
  releaseItemBlock,
  savedFrom,
  spacerBlock,
  twoColumnsBlock,
} from "./blocks";
import { fieldInline } from "./field";

// withSavedFrom gives one of BlockNote's own blocks the optional savedFrom
// prop, so the first block of an inserted saved block can carry it whatever
// its type. ogen ignores props it doesn't know.
function withSavedFrom<S extends { config: { propSchema: object } }>(spec: S): S {
  return { ...spec, config: { ...spec.config, propSchema: { ...spec.config.propSchema, savedFrom } } };
}

// emailSchema is what an email may hold: exactly the blocks ogen's renderer
// draws (marketing.proto's Broadcast comment), so nothing else can be
// inserted. BlockNote's video, audio, file, code, toggle, checklist and table
// blocks are left out; headings stop at level 3; text styles are bold,
// italic, underline, strike and a brand colour.
export const emailSchema = BlockNoteSchema.create({
  blockSpecs: {
    paragraph: withSavedFrom(defaultBlockSpecs.paragraph),
    heading: withSavedFrom(createHeadingBlockSpec({ levels: [1, 2, 3], allowToggleHeadings: false })),
    bulletListItem: withSavedFrom(defaultBlockSpecs.bulletListItem),
    numberedListItem: withSavedFrom(defaultBlockSpecs.numberedListItem),
    quote: withSavedFrom(defaultBlockSpecs.quote),
    image: imageBlock(),
    button: buttonBlock(),
    releaseItem: releaseItemBlock(),
    featureHighlight: featureHighlightBlock(),
    twoColumns: twoColumnsBlock(),
    promoCode: promoCodeBlock(),
    event: eventBlock(),
    divider: dividerBlock(),
    spacer: spacerBlock(),
  },
  inlineContentSpecs: {
    text: defaultInlineContentSpecs.text,
    link: defaultInlineContentSpecs.link,
    field: fieldInline,
  },
  styleSpecs: {
    bold: defaultStyleSpecs.bold,
    italic: defaultStyleSpecs.italic,
    underline: defaultStyleSpecs.underline,
    strike: defaultStyleSpecs.strike,
    textColor: defaultStyleSpecs.textColor,
  },
});

export type EmailEditor = BlockNoteEditor<typeof emailSchema.blockSchema, typeof emailSchema.inlineContentSchema, typeof emailSchema.styleSchema>;
export type EmailBlock = EmailEditor["document"][number];
export type EmailBlockType = keyof typeof emailSchema.blockSchema;

// OGEN_BLOCKS are Ogen's prepared blocks, in the order the / menu and the
// library offer them.
export const OGEN_BLOCKS = ["button", "releaseItem", "featureHighlight", "twoColumns", "promoCode", "event", "divider", "spacer"] as const;
