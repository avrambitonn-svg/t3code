import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { T } from "gt-react";
import { type ComponentProps, useState } from "react";
import { useRoomStore } from "../../roomStore";
import { RoomSettings } from "./RoomControl";
import { RoundTableOrderStrip } from "./RoundTableOrderStrip";

export function RoomPanel({
  threadRef,
  ...order
}: ComponentProps<typeof RoundTableOrderStrip> & { threadRef: ScopedThreadRef }) {
  const [settings, setSettings] = useState(false);
  const active = useRoomStore((state) => Boolean(state.debates[scopedThreadKey(threadRef)]));
  const button =
    "flex-1 rounded-md px-1 py-1 text-xs text-muted-foreground hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs";
  return (
    <div data-room-panel className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 gap-1 p-1.5">
        <button
          type="button"
          className={button}
          aria-pressed={!settings}
          onClick={() => setSettings(false)}
        >
          <T>Participants</T>
        </button>
        <button
          type="button"
          className={button}
          aria-pressed={settings}
          onClick={() => setSettings(true)}
        >
          <T>Settings</T>
        </button>
      </div>
      <div
        key={String(settings)}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-1.5"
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
                <T>Everyone replies in order in this chat</T>
              )}
            </p>
            <RoundTableOrderStrip {...order} />
          </>
        )}
      </div>
    </div>
  );
}
