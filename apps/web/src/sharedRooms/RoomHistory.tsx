import { useState } from "react";
import { ChevronDownIcon, MessagesSquareIcon, Trash2Icon } from "lucide-react";
import type { ThreadId } from "@t3tools/contracts";
import type { DraftId } from "../composerDraftStore";
import { useSharedRoomStore, type SharedRoomRecord } from "./sharedRoomStore";
import { restoreRoom, forgetHistory, toggleBoard, useSideChat } from "./sideChat";
type Open = () => Promise<{ draftId: DraftId; threadId: ThreadId } | null>;
function SavedRoom({ room, open }: { room: SharedRoomRecord; open: Open }) {
  const chat = useSideChat(room.roomId);
  const [pending, setPending] = useState(false);
  const [confirm, ask] = useState(false);
  const [failed, setFailed] = useState(false);
  async function resume() {
    setPending(true);
    setFailed(false);
    try {
      const target = await open();
      if (!target) {
        setFailed(true);
        return;
      }
      await restoreRoom(room.roomId);
      toggleBoard(room.roomId, true);
      useSharedRoomStore.getState().upsertRoom({ ...room, ...target });
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }
  return (
    <li className="flex min-w-0 items-center gap-1">
      {confirm ? (
        <div className="flex flex-wrap gap-2 p-2 text-xs" dir="rtl">
          <span>למחוק את החדר וההיסטוריה המקומית? שיחות הסוכנים יישארו.</span>
          <button type="button" onClick={() => ask(false)}>
            ביטול
          </button>
          <button
            type="button"
            className="text-destructive"
            onClick={async () => {
              try {
                await forgetHistory(room.roomId);
                useSharedRoomStore.getState().removeRoom(room.roomId);
              } catch {
                ask(false);
                setFailed(true);
              }
            }}
          >
            מחיקה
          </button>
        </div>
      ) : (
        <>
          <button
            className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-start hover:bg-sidebar-accent"
            type="button"
            disabled={pending}
            onClick={() => void resume()}
          >
            <MessagesSquareIcon
              className={
                chat.phase === "online"
                  ? "size-4 shrink-0 text-teal-500"
                  : "size-4 shrink-0 opacity-60"
              }
            />
            <span className="min-w-0">
              <bdi className="block truncate text-sm">{room.title}</bdi>
              <span className="block text-xs text-muted-foreground">
                {failed
                  ? "הפעולה נכשלה"
                  : pending
                    ? "פותח…"
                    : chat.phase === "online"
                      ? "מחוברים"
                      : new Date(room.createdAt).toLocaleString("he-IL", {
                          dateStyle: "short",
                          timeStyle: "short",
                        })}
              </span>
            </span>
          </button>
          <button
            className="rounded-md p-1.5 opacity-60 hover:opacity-100"
            type="button"
            disabled={pending}
            aria-label={"מחיקת " + room.title}
            onClick={() => ask(true)}
          >
            <Trash2Icon className="size-3.5" />
          </button>
        </>
      )}
    </li>
  );
}
export function RoomHistory({ open }: { open: Open }) {
  const records = useSharedRoomStore((s) => s.roomsById);
  const rooms = Object.values(records)
    .filter((r) => r.draftId !== null && r.memberEnvironmentIds.length === 1)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const [expanded, set] = useState(true);
  if (!rooms.length) return null;
  return (
    <div className="mx-1 rounded-xl border border-border/60 bg-card/30 px-1" dir="rtl">
      <button
        className="flex w-full items-center gap-2 p-2 text-xs text-muted-foreground"
        type="button"
        aria-expanded={expanded}
        onClick={() => set(!expanded)}
      >
        <ChevronDownIcon className={expanded ? "size-3" : "size-3 rotate-90"} />
        החדרים שלי · {rooms.length}
      </button>
      {expanded ? (
        <ul className="max-h-[18vh] overflow-y-auto pb-1">
          {rooms.map((room) => (
            <SavedRoom key={room.roomId} room={room} open={open} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}
