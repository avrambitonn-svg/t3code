import { ScrollTextIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../ui/button";
import { Dialog, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from "../ui/dialog";
import {
  VIBE_PRAYER_AMEN,
  VIBE_PRAYER_BANNER,
  VIBE_PRAYER_BYLINE,
  VIBE_PRAYER_LINES,
  VIBE_PRAYER_TITLE,
} from "./vibePrayerText";

/** A small banner over the composer of a new chat; a click opens the vibe coding prayer. */
export function VibePrayerBanner() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        dir="rtl"
        data-vibe-prayer-banner
        onClick={() => setOpen(true)}
        className="pointer-events-auto mt-4 inline-flex max-w-full items-center gap-2 rounded-full border border-border bg-card/60 px-3.5 py-1.5 text-xs font-medium text-muted-foreground outline-none transition-colors hover:border-ring/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <ScrollTextIcon className="size-3.5 shrink-0" />
        <span className="truncate">{VIBE_PRAYER_BANNER}</span>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup className="sm:max-w-xl">
          <div dir="rtl" data-vibe-prayer className="flex min-h-0 flex-col">
            <DialogHeader>
              <DialogTitle>{VIBE_PRAYER_TITLE}</DialogTitle>
              <p className="text-xs text-muted-foreground">{VIBE_PRAYER_BYLINE}</p>
            </DialogHeader>
            <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-6 py-2 text-start font-serif text-base leading-relaxed text-foreground">
              {VIBE_PRAYER_LINES.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
            <DialogFooter>
              <Button type="button" onClick={() => setOpen(false)}>
                {VIBE_PRAYER_AMEN}
              </Button>
            </DialogFooter>
          </div>
        </DialogPopup>
      </Dialog>
    </>
  );
}
