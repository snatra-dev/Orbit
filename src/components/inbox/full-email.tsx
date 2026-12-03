"use client";

import { ChevronDown, ChevronUp, Loader2 } from "lucide-react";
import { Fragment, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { getCandidateEmailAction } from "@/server/actions/inbox";
import type { FullEmail } from "@/server/services/gmail";

export const fmtSent = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));

const URL_PATTERN = /(https?:\/\/[^\s<>"')\]]+)/g;

/** Plain text with web links made clickable. Rendered as React text, never as HTML. */
function Linkified({ text }: { text: string }) {
  return text.split(URL_PATTERN).map((part, i) =>
    i % 2 === 1 ? (
      <a key={i} href={part} target="_blank" rel="noreferrer noopener" className="break-all text-primary underline-offset-2 hover:underline">
        {part}
      </a>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    ),
  );
}

/** The email body, with the sentence the date came from highlighted (when it's found as-is). */
export function Body({ text, snippet }: { text: string; snippet: string }) {
  const at = snippet ? text.indexOf(snippet) : -1;
  if (at < 0) return <Linkified text={text} />;
  return (
    <>
      <Linkified text={text.slice(0, at)} />
      <mark className="rounded bg-primary/20 px-0.5 text-foreground">
        <Linkified text={snippet} />
      </mark>
      <Linkified text={text.slice(at + snippet.length)} />
    </>
  );
}

/**
 * "Show full email" for a Review-inbox suggestion: fetches the email from Gmail when opened
 * (nothing is stored in Orbit) and keeps it while the card is on screen.
 */
export function FullEmail({ candidateId, snippet }: { candidateId: string; snippet: string }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState<FullEmail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, startLoading] = useTransition();
  const panelId = `email-${candidateId}`;

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && !email) {
      setError(null);
      startLoading(async () => {
        const res = await getCandidateEmailAction(candidateId);
        if (res.ok) setEmail(res.data);
        else setError(res.error);
      });
    }
  };

  return (
    <div className="mt-2">
      <Button
        variant="ghost"
        size="sm"
        className="-ml-2 text-muted-foreground"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={toggle}
      >
        {open ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
        {open ? "Hide email" : "Show full email"}
      </Button>
      {open ? (
        <section id={panelId} aria-label="Full email" className="mt-1 rounded-xl border bg-background/60">
          {loading ? (
            <p className="flex items-center gap-2 px-4 py-6 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden /> Loading the email from Gmail…
            </p>
          ) : error ? (
            <p role="alert" className="px-4 py-4 text-sm text-destructive">
              {error}
            </p>
          ) : email ? (
            <>
              <header className="space-y-0.5 border-b px-4 py-3 text-sm">
                <p className="font-medium">{email.subject}</p>
                <p className="text-xs text-muted-foreground">
                  {email.from} · <span className="tabular">{fmtSent(email.date)}</span>
                </p>
              </header>
              <div className="max-h-[60vh] overflow-y-auto px-4 py-3 text-sm leading-relaxed break-words whitespace-pre-wrap">
                {email.text ? <Body text={email.text} snippet={snippet} /> : <span className="text-muted-foreground">This email has no text.</span>}
              </div>
            </>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
