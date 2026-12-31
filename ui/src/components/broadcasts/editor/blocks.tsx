"use client";

import { createReactBlockSpec } from "@blocknote/react";
import { ImageBlock } from "./ImageBlock";
import { isHttpsURL, isLink } from "./email";
import { BlockFrame, type SettingsField } from "./settings";

// Ogen's own blocks, each drawn the way ogen's renderer draws it in the email
// (src/infra/email/broadcast). Their names and props are the ones ogen's
// Validate accepts; marketing.proto lists them. Every block also carries an
// optional savedFrom: the saved block a copy came from.

export const savedFrom = { default: undefined, type: "string" } as const;

 
type AnyEditor = any;
type Props = Record<string, unknown>;

function update(editor: AnyEditor, block: { id: string }, patch: Props) {
  editor.updateBlock(block, { props: patch });
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

function linkProblem(v: unknown, what = "link"): string[] {
  const s = str(v).trim();
  return s && !isLink(s) ? [`The ${what} must be https, http or mailto`] : [];
}

function imageProblem(v: unknown): string[] {
  const s = str(v).trim();
  return s && !isHttpsURL(s) ? ["The image must be an https address"] : [];
}

function altProblem(url: unknown, alt: unknown): string[] {
  return str(url).trim() && !str(alt).trim() ? ["No alt text"] : [];
}

function required(v: unknown, note: string): string[] {
  return str(v).trim() ? [] : [note];
}

// Frame is BlockFrame wired to a block: its settings write the block's props.
function Frame({
  block,
  editor,
  title,
  fields,
  problems,
  children,
}: {
  block: { id: string; props: Props };
  editor: AnyEditor;
  title: string;
  fields: SettingsField[];
  problems: string[];
  children: React.ReactNode;
}) {
  return (
    <BlockFrame
      id={block.id}
      title={title}
      editable={editor.isEditable}
      props={block.props}
      fields={fields}
      problems={problems}
      onChange={(patch) => update(editor, block, patch)}
    >
      {children}
    </BlockFrame>
  );
}

function Arrow() {
  return <span aria-hidden> →</span>;
}

// ── button ───────────────────────────────────────────────────────────────────

const BUTTON_FIELDS: SettingsField[] = [
  { kind: "text", prop: "label", label: "Label" },
  { kind: "link", prop: "href", label: "Link", hint: "UTM tags are added when it sends." },
  {
    kind: "segmented",
    prop: "variant",
    label: "Style",
    options: [
      { key: "filled", label: "Filled" },
      { key: "outline", label: "Outline" },
      { key: "link", label: "Text link" },
    ],
  },
  {
    kind: "segmented",
    prop: "align",
    label: "Align",
    options: [
      { key: "left", label: "Left" },
      { key: "center", label: "Centre" },
    ],
  },
  { kind: "switch", prop: "fullWidthOnPhones", label: "Full width on phones" },
];

export const buttonBlock = createReactBlockSpec(
  {
    type: "button",
    propSchema: {
      label: { default: "" },
      href: { default: "" },
      variant: { default: "filled", values: ["filled", "outline", "link"] },
      align: { default: "left", values: ["left", "center"] },
      fullWidthOnPhones: { default: false },
      savedFrom,
    },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const p = block.props;
      return (
        <Frame
          block={block}
          editor={editor}
          title="Button"
          fields={BUTTON_FIELDS}
          problems={[...required(p.label, "Needs a label"), ...required(p.href, "Needs a link"), ...linkProblem(p.href)]}
        >
          <div className="email-button-row" data-align={p.align}>
            <span className={`email-button email-button-${p.variant}`}>{p.label || "Button"}</span>
          </div>
        </Frame>
      );
    },
  },
);

// ── release item ─────────────────────────────────────────────────────────────

const RELEASE_FIELDS: SettingsField[] = [
  { kind: "text", prop: "label", label: "Label", hint: "For example New, Rolling out or Beta." },
  { kind: "text", prop: "title", label: "Title" },
  { kind: "textarea", prop: "text", label: "Text" },
  { kind: "link", prop: "href", label: "Link" },
  { kind: "text", prop: "linkLabel", label: "Link words" },
  { kind: "image", prop: "imageUrl", label: "Image (optional)" },
  { kind: "text", prop: "imageAlt", label: "Alt text" },
];

export const releaseItemBlock = createReactBlockSpec(
  {
    type: "releaseItem",
    propSchema: {
      label: { default: "New" },
      title: { default: "" },
      text: { default: "" },
      href: { default: "" },
      linkLabel: { default: "Read more" },
      imageUrl: { default: "" },
      imageAlt: { default: "" },
      savedFrom,
    },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const p = block.props;
      return (
        <Frame
          block={block}
          editor={editor}
          title="Release item"
          fields={RELEASE_FIELDS}
          problems={[
            ...required(p.title, "Needs a title"),
            ...linkProblem(p.href),
            ...imageProblem(p.imageUrl),
            ...altProblem(p.imageUrl, p.imageAlt),
          ]}
        >
          <div className="email-release">
            {p.imageUrl && isHttpsURL(p.imageUrl) && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={p.imageUrl} alt={p.imageAlt} className="email-img mb-4" />
            )}
            {p.label && <span className="email-tag">{p.label}</span>}
            <h3 className="email-h3">{p.title || "Title"}</h3>
            {p.text && <p className="email-small-text">{p.text}</p>}
            {p.href && (
              <span className="email-text-link">
                {p.linkLabel || "Read more"}
                <Arrow />
              </span>
            )}
          </div>
        </Frame>
      );
    },
  },
);

// ── feature highlight ────────────────────────────────────────────────────────

const FEATURE_FIELDS: SettingsField[] = [
  { kind: "image", prop: "imageUrl", label: "Image" },
  { kind: "text", prop: "imageAlt", label: "Alt text" },
  {
    kind: "segmented",
    prop: "imagePosition",
    label: "Image",
    options: [
      { key: "left", label: "Left" },
      { key: "right", label: "Right" },
      { key: "top", label: "Above" },
    ],
  },
  { kind: "text", prop: "title", label: "Title" },
  { kind: "textarea", prop: "text", label: "Text" },
  { kind: "text", prop: "buttonLabel", label: "Button label" },
  { kind: "link", prop: "buttonHref", label: "Button link", hint: "Leave empty for no button." },
];

export const featureHighlightBlock = createReactBlockSpec(
  {
    type: "featureHighlight",
    propSchema: {
      imageUrl: { default: "" },
      imageAlt: { default: "" },
      imagePosition: { default: "top", values: ["left", "right", "top"] },
      title: { default: "" },
      text: { default: "" },
      buttonLabel: { default: "Learn more" },
      buttonHref: { default: "" },
      savedFrom,
    },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const p = block.props;
      const side = p.imageUrl && p.imagePosition !== "top" ? p.imagePosition : "top";
      const needsImage = (p.imagePosition === "left" || p.imagePosition === "right") && !p.imageUrl.trim();
      const image =
        p.imageUrl && isHttpsURL(p.imageUrl) ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={p.imageUrl} alt={p.imageAlt} className="email-img" />
        ) : (
          <div className="email-img-placeholder">Image</div>
        );
      return (
        <Frame
          block={block}
          editor={editor}
          title="Feature highlight"
          fields={FEATURE_FIELDS}
          problems={[
            ...required(p.title, "Needs a title"),
            ...(needsImage ? [`Needs an image on the ${p.imagePosition}`] : []),
            ...imageProblem(p.imageUrl),
            ...altProblem(p.imageUrl, p.imageAlt),
            ...linkProblem(p.buttonHref, "button link"),
          ]}
        >
          <div className="email-feature" data-side={side}>
            {(side === "top" || side === "left") && <div className="email-feature-media">{image}</div>}
            <div className="email-feature-body">
              <h3 className="email-h3">{p.title || "Title"}</h3>
              {p.text && <p className="email-text mb-4">{p.text}</p>}
              {p.buttonHref && <span className="email-button email-button-filled email-button-small">{p.buttonLabel || "Learn more"}</span>}
            </div>
            {side === "right" && <div className="email-feature-media">{image}</div>}
          </div>
        </Frame>
      );
    },
  },
);

// ── two columns ──────────────────────────────────────────────────────────────

function columnFields(side: "left" | "right", label: string): SettingsField[] {
  return [
    { kind: "section", label },
    { kind: "text", prop: `${side}Title`, label: "Title" },
    { kind: "textarea", prop: `${side}Text`, label: "Text" },
    { kind: "link", prop: `${side}Href`, label: "Link" },
    { kind: "text", prop: `${side}LinkLabel`, label: "Link words" },
    { kind: "image", prop: `${side}ImageUrl`, label: "Image (optional)" },
    { kind: "text", prop: `${side}ImageAlt`, label: "Alt text" },
  ];
}

const COLUMN_FIELDS = [...columnFields("left", "Left column"), ...columnFields("right", "Right column")];

function Column({ p, side }: { p: Props; side: "left" | "right" }) {
  const img = str(p[`${side}ImageUrl`]);
  return (
    <div className="email-column">
      {img && isHttpsURL(img) && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={img} alt={str(p[`${side}ImageAlt`])} className="email-img mb-3" />
      )}
      <h3 className="email-h3 email-h3-small">{str(p[`${side}Title`]) || "Title"}</h3>
      {str(p[`${side}Text`]) && <p className="email-small-text">{str(p[`${side}Text`])}</p>}
      {str(p[`${side}Href`]) && (
        <span className="email-text-link">
          {str(p[`${side}LinkLabel`]) || "Read more"}
          <Arrow />
        </span>
      )}
    </div>
  );
}

export const twoColumnsBlock = createReactBlockSpec(
  {
    type: "twoColumns",
    propSchema: {
      leftTitle: { default: "" },
      leftText: { default: "" },
      leftHref: { default: "" },
      leftLinkLabel: { default: "Read more" },
      leftImageUrl: { default: "" },
      leftImageAlt: { default: "" },
      rightTitle: { default: "" },
      rightText: { default: "" },
      rightHref: { default: "" },
      rightLinkLabel: { default: "Read more" },
      rightImageUrl: { default: "" },
      rightImageAlt: { default: "" },
      savedFrom,
    },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const p = block.props as Props;
      return (
        <Frame
          block={block}
          editor={editor}
          title="Two columns"
          fields={COLUMN_FIELDS}
          problems={[
            ...required(p.leftTitle, "The left column needs a title"),
            ...required(p.rightTitle, "The right column needs a title"),
            ...linkProblem(p.leftHref),
            ...linkProblem(p.rightHref),
            ...imageProblem(p.leftImageUrl),
            ...imageProblem(p.rightImageUrl),
            ...altProblem(p.leftImageUrl, p.leftImageAlt),
            ...altProblem(p.rightImageUrl, p.rightImageAlt),
          ]}
        >
          <div className="email-columns">
            <Column p={p} side="left" />
            <Column p={p} side="right" />
          </div>
        </Frame>
      );
    },
  },
);

// ── promo code ───────────────────────────────────────────────────────────────

const PROMO_FIELDS: SettingsField[] = [
  { kind: "text", prop: "intro", label: "Intro line", placeholder: "3 months of Pro, on us" },
  { kind: "text", prop: "code", label: "Code" },
  { kind: "date", prop: "expiresOn", label: "Use it by", hint: "Left out of the email once this day has passed." },
];

function fmtDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export const promoCodeBlock = createReactBlockSpec(
  {
    type: "promoCode",
    propSchema: {
      intro: { default: "" },
      code: { default: "" },
      expiresOn: { default: "" },
      savedFrom,
    },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const p = block.props;
      const badDate = p.expiresOn && !/^\d{4}-\d{2}-\d{2}$/.test(p.expiresOn);
      return (
        <Frame
          block={block}
          editor={editor}
          title="Promo code"
          fields={PROMO_FIELDS}
          problems={[...required(p.code, "Needs a code"), ...(badDate ? ["The date must be YYYY-MM-DD"] : [])]}
        >
          <div className="email-promo">
            {p.intro && <p className="email-promo-intro">{p.intro}</p>}
            <span className="email-promo-code">{p.code || "CODE"}</span>
            {p.expiresOn && !badDate && <p className="email-promo-expiry">Use it by {fmtDay(p.expiresOn)}</p>}
          </div>
        </Frame>
      );
    },
  },
);

// ── event ────────────────────────────────────────────────────────────────────

const EVENT_FIELDS: SettingsField[] = [
  { kind: "text", prop: "title", label: "Title" },
  { kind: "datetime", prop: "start", label: "Starts" },
  { kind: "timezone", prop: "timeZone", label: "Time zone" },
  { kind: "text", prop: "place", label: "Place", placeholder: "online" },
  { kind: "link", prop: "href", label: "Sign-up link" },
  { kind: "text", prop: "buttonLabel", label: "Button label" },
];

function eventWhen(start: string, tz: string): { month: string; day: string; line: string } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(start);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  const month = d.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" }).toUpperCase();
  const weekday = d.toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
  return { month, day: String(+m[3]), line: `${weekday} ${+m[3]} ${d.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" })} · ${m[4]}:${m[5]} ${tz || "UTC"}` };
}

export const eventBlock = createReactBlockSpec(
  {
    type: "event",
    propSchema: {
      title: { default: "" },
      start: { default: "" },
      timeZone: { default: "UTC" },
      place: { default: "" },
      href: { default: "" },
      buttonLabel: { default: "Save a seat" },
      savedFrom,
    },
    content: "none",
  },
  {
    render: ({ block, editor }) => {
      const p = block.props;
      const when = eventWhen(p.start, p.timeZone);
      return (
        <Frame
          block={block}
          editor={editor}
          title="Event"
          fields={EVENT_FIELDS}
          problems={[...required(p.title, "Needs a title"), ...(when ? [] : ["Needs a start date and time"]), ...linkProblem(p.href)]}
        >
          <div className="email-event">
            <div className="email-event-date">
              <span className="email-event-month">{when?.month ?? "MON"}</span>
              <span className="email-event-day">{when?.day ?? "—"}</span>
            </div>
            <div>
              <h3 className="email-h3 mb-1">{p.title || "Title"}</h3>
              <p className="email-small-text">
                {when?.line ?? "Date and time"}
                {p.place && ` · ${p.place}`}
              </p>
              {p.href && <span className="email-button email-button-filled email-button-small">{p.buttonLabel || "Save a seat"}</span>}
            </div>
          </div>
        </Frame>
      );
    },
  },
);

// ── divider and spacer ───────────────────────────────────────────────────────

export const dividerBlock = createReactBlockSpec(
  {
    type: "divider",
    propSchema: { color: { default: "rule", values: ["rule", "ink"] }, savedFrom },
    content: "none",
  },
  {
    render: ({ block, editor }) => (
      <Frame
        block={block}
        editor={editor}
        title="Divider"
        problems={[]}
        fields={[
          {
            kind: "segmented",
            prop: "color",
            label: "Colour",
            options: [
              { key: "rule", label: "Light" },
              { key: "ink", label: "Ink" },
            ],
          },
        ]}
      >
        <hr className="email-divider" data-color={block.props.color} />
      </Frame>
    ),
  },
);

export const spacerBlock = createReactBlockSpec(
  {
    type: "spacer",
    propSchema: { size: { default: 32, values: [16, 32, 48] }, savedFrom },
    content: "none",
  },
  {
    render: ({ block, editor }) => (
      <Frame
        block={block}
        editor={editor}
        title="Spacer"
        problems={[]}
        fields={[
          {
            kind: "segmented",
            prop: "size",
            label: "Space",
            options: [
              { key: "16", label: "16 px" },
              { key: "32", label: "32 px" },
              { key: "48", label: "48 px" },
            ],
          },
        ]}
      >
        <div className="email-spacer" style={{ height: block.props.size }}>
          <span>Spacer · {block.props.size} px</span>
        </div>
      </Frame>
    ),
  },
);

// ── image ────────────────────────────────────────────────────────────────────

// imageBlock replaces BlockNote's own image block with ogen's: url, alt, a
// click-through link, a width of small, medium or full, and a caption. name
// is only for BlockNote's file drop, which sets it while it uploads.
export const imageBlock = createReactBlockSpec(
  {
    type: "image",
    propSchema: {
      url: { default: "" },
      alt: { default: "" },
      href: { default: "" },
      width: { default: "full", values: ["small", "medium", "full"] },
      caption: { default: "" },
      name: { default: "" },
      savedFrom,
    },
    content: "none",
  },
  {
    meta: { fileBlockAccept: ["image/png", "image/jpeg", "image/gif"] },
    render: ({ block, editor }) => (
      <ImageBlock
        block={block}
        editable={editor.isEditable}
        onChange={(patch) => update(editor, block, patch)}
        problems={[...imageProblem(block.props.url), ...linkProblem(block.props.href), ...altProblem(block.props.url, block.props.alt)]}
      />
    ),
  },
);
