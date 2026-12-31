"use client";

import { useEffect, useState } from "react";
import { errorMessage } from "@/components/audience/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useToast } from "@/components/ui/toast";
import { getMe } from "@/lib/auth";
import { sendTest } from "./api";
import type { Broadcast } from "./types";

// The last test of each broadcast is kept in this browser, so the review can
// say when one went out. ogen logs test sends apart from the broadcast and
// doesn't report them back.
const key = (id: string) => `broadcast-test:${id}`;

export interface LastTest {
  at: string;
  to: string[];
}

export function lastTest(id: string): LastTest | null {
  try {
    const raw = localStorage.getItem(key(id));
    return raw ? (JSON.parse(raw) as LastTest) : null;
  } catch {
    return null;
  }
}

function rememberTest(id: string, to: string[]) {
  try {
    localStorage.setItem(key(id), JSON.stringify({ at: new Date().toISOString(), to }));
  } catch {
    /* a convenience only */
  }
}

// SendTestButton sends the saved broadcast to up to five addresses. Tests
// skip the topic and confirmation gates and never count in the report.
export function SendTestButton({ broadcast, beforeSend, onSent }: { broadcast: Broadcast; beforeSend?: () => Promise<void>; onSent?: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || to) return;
    const last = lastTest(broadcast.id);
    if (last) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setTo(last.to.join(", "));
      return;
    }
    getMe()
      .then((u) => u && setTo((t) => t || u.email))
      .catch(() => {});
  }, [open, to, broadcast.id]);

  const emails = to
    .split(/[,\s;]+/)
    .map((e) => e.trim())
    .filter(Boolean);

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      await beforeSend?.();
      const r = await sendTest(broadcast.id, emails);
      rememberTest(broadcast.id, emails);
      setOpen(false);
      toast(`Test sent to ${emails.join(", ")}${r.queued < emails.length ? ` (${r.queued} queued)` : ""}.`);
      onSent?.();
    } catch (e) {
      setError(errorMessage(e, "Couldn’t send the test."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm">
          Send test
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80">
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="test-to">Send a test to</Label>
            <Input id="test-to" inputSize="sm" value={to} onChange={(e) => setTo(e.target.value)} placeholder="you@getogen.com" autoFocus />
            <p className="text-[12px] leading-4 text-tertiary-foreground">
              Up to five addresses. It sends the saved email; personal fields use each address’s own contact, or the fallbacks. Tests
              aren’t counted in the report.
            </p>
          </div>
          {emails.length > 5 && <p className="text-[12px] text-destructive">At most five addresses.</p>}
          {error && <p className="text-[12px] text-destructive">{error}</p>}
          <Button type="submit" variant="defaultInverted" size="sm" className="self-end" disabled={busy || emails.length === 0 || emails.length > 5}>
            {busy ? "Sending…" : emails.length > 1 ? `Send to ${emails.length} addresses` : "Send test"}
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}
