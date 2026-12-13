import { scopedThreadKey } from "@t3tools/client-runtime/environment";

import { T } from "gt-react";
import { type ComponentProps, useState } from "react";
import { useRoomStore } from "../../roomStore";
import { RoomSettings } from "./RoomControl";
import { RoundTableOrderStrip } from "./RoundTableOrderStrip";

export function RoomPanel({ threadRef, ...order }: ComponentProps<typeof RoundTableOrderStrip>) {
  const [settings, setSettings] = useState(false);
  const active = useRoomStore((state) => Boolean(state.debates[scopedThreadKey(threadRef)]));
  return (
    <div data-room-panel className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 gap-4 border-b border-border px-4">
        <button
          type="button"
          data-picker-section
          aria-pressed={!settings}
          onClick={() => setSettings(false)}
        >
          <T>Participants</T>
        </button>
        <button
          type="button"
          data-picker-section
          aria-pressed={settings}
          onClick={() => setSettings(true)}
        >
          <T>Settings</T>
        </button>
      </div>
      <div
        key={String(settings)}
        data-room-scroll
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2 [overflow-anchor:none] [scrollbar-gutter:stable]"
      >
        {settings ? (
          <RoomSettings />
        ) : (
          <>
            <p dir="auto" className="mb-2 px-1 text-xs text-muted-foreground">
              {active ? (
                <T>
                  Participant changes apply to your next message. Debate settings apply after this
                  round.
                </T>
              ) : (
                <T>Drag a card to change the speaking order</T>
              )}
            </p>
            <RoundTableOrderStrip threadRef={threadRef} {...order} />
          </>
        )}
      </div>
    </div>
  );
}
