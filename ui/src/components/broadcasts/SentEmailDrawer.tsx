"use client";

import { useEffect, useState } from "react";
import { errorMessage } from "@/components/audience/api";
import { EmailDetailView } from "@/components/tenants/EmailsCard";
import { Drawer, DrawerBody, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { Loader } from "@/components/ui/loader";
import { getSent } from "./api";
import type { SentEmailDetail } from "./types";

// SentEmailDrawer is one sent marketing email in the drawer the tenant Emails
// tab uses: its body, headers and delivery, open and click timeline.
export function SentEmailDrawer({
  emailId,
  title,
  to,
  onClose,
}: {
  emailId: string | null;
  title: string;
  to: string;
  onClose: () => void;
}) {
  const [detail, setDetail] = useState<SentEmailDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!emailId) return;
    const ctl = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDetail(null);
    setError(null);
    getSent(emailId, ctl.signal)
      .then(setDetail)
      .catch((e) => {
        if (!ctl.signal.aborted) setError(errorMessage(e, "Couldn’t load the email."));
      });
    return () => ctl.abort();
  }, [emailId]);

  return (
    <Drawer open={emailId !== null} onOpenChange={(o) => !o && onClose()}>
      <DrawerContent className="max-w-[min(44rem,calc(100vw-2.5rem))]">
        <DrawerHeader>
          <DrawerTitle className="truncate">{detail?.subject || title}</DrawerTitle>
          <DrawerDescription className="truncate">{to}</DrawerDescription>
        </DrawerHeader>
        <DrawerBody>
          {error ? (
            <p className="py-4 text-xs text-tertiary-foreground">Failed to load — {error}</p>
          ) : detail ? (
            <EmailDetailView detail={detail} />
          ) : (
            <div className="flex items-center gap-2 py-4 text-xs text-tertiary-foreground">
              <Loader className="size-3.5 border-[1.5px]" />
              Loading email…
            </div>
          )}
        </DrawerBody>
      </DrawerContent>
    </Drawer>
  );
}
