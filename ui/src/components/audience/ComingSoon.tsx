import Link from "next/link";
import { Button } from "@/components/ui/button";

// ComingSoon is a Marketing page the sidebar names before it is built
// (Broadcasts and Sent log in CON-664, Journeys in CON-666).
export function ComingSoon({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="flex flex-1 flex-col overflow-auto">
      <header className="flex h-20 shrink-0 items-center border-b border-border px-6">
        <div className="flex flex-col">
          <span className="text-xs text-tertiary-foreground">Marketing</span>
          <h1 className="font-display text-2xl leading-tight font-medium">{title}</h1>
        </div>
      </header>
      <div className="p-6">
        <section className="flex flex-col items-start gap-3 rounded-xl bg-primary p-8">
          <p className="max-w-xl text-sm text-secondary-foreground">{children}</p>
          <Button asChild variant="outline" size="sm">
            <Link href="/audience">Open Audience</Link>
          </Button>
        </section>
      </div>
    </main>
  );
}
