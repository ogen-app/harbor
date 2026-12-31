"use client";

import { cn } from "@/lib/utils";

// PREVIEW_CSP is prepended to an email ogen rendered for a preview. Broadcasts
// use hosted images, so https images and fonts load; nothing else does, and
// the sandbox keeps any script from running or reaching Harbor's origin. The
// email is ogen's own render, with no tracking pixel in it.
const PREVIEW_CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline' https:; img-src https: data:; font-src https: data:">`;

// EmailFrame shows a rendered email in a sandboxed iframe.
export function EmailFrame({ html, title, className }: { html: string; title: string; className?: string }) {
  return (
    <iframe
      title={title}
      sandbox=""
      referrerPolicy="no-referrer"
      srcDoc={`${PREVIEW_CSP}${html}`}
      className={cn("block border-0 bg-white", className)}
    />
  );
}
