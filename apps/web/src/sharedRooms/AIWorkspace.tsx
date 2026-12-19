import { useState, useEffect, useRef } from "react";
import { createModelSelection } from "@t3tools/shared/model";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { BotIcon, ArrowUpIcon, UsersRoundIcon } from "lucide-react";
import { type ProviderInstanceEntry, isProviderInstancePickerReady } from "../providerInstances";
import ChatMarkdown from "../components/ChatMarkdown";
import { Button } from "../components/ui/button";
import { useSharedRoomStore, type SharedRoomRecord } from "./sharedRoomStore";
import {
  useSideChat,
  allowReplies,
  seatModel,
  takeTurn,
  showChat,
  toggleBoard,
  type Seat,
} from "./sideChat";
import { runRoomModel } from "./runRoomModel";

export function BoardButton({ id }: { id: string }) {
  const room = useSideChat(id);
  return (
    <Button
      type="button"
      size="xs"
      variant={room.board ? "secondary" : "outline"}
      onClick={() => toggleBoard(id, !room.board)}
    >
      <UsersRoundIcon className="size-4" />
      {room.board ? "שיחה מקומית" : "חדר AI"}
    </Button>
  );
}
function Speaker({ seat, mine, busy }: { seat: Seat | null; mine: boolean; busy: boolean }) {
  return (
    <div
      dir="ltr"
      data-speaker-side={mine ? "left" : "right"}
      className={
        "flex min-w-0 flex-1 items-center gap-2 " + (mine ? "" : "flex-row-reverse text-right")
      }
    >
      <div
        className={
          "flex size-8 shrink-0 items-center justify-center rounded-full " +
          (mine
            ? "bg-teal-500/15 text-teal-600 dark:text-teal-300"
            : "bg-violet-500/15 text-violet-600 dark:text-violet-300")
        }
      >
        <BotIcon className="size-5" />
      </div>
      <div className="min-w-0">
        <div className="truncate text-sm font-semibold">
          {seat?.model || (mine ? "המודל שלי" : "המודל של החבר")}
        </div>
        <div className="truncate text-xs text-muted-foreground">
          <bdi>{seat?.name || (mine ? "בחירת מודל" : "ממתינים לחבר")}</bdi>
          {busy ? " · כותב…" : ""}
        </div>
      </div>
    </div>
  );
}
export function AIWorkspace({
  room,
  environmentId,
  projectId,
  providers,
}: {
  room: SharedRoomRecord;
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
  providers: readonly ProviderInstanceEntry[];
}) {
  const id = room.roomId,
    chat = useSideChat(id);
  const mine = useSharedRoomStore((s) => s.selfUsername);
  const name = (mine.trim() || room.membersSnapshot[environmentId]?.username || "אני").slice(0, 48);
  const options = providers.filter(isProviderInstancePickerReady).flatMap((p) =>
    p.models.map((m) => ({
      key: JSON.stringify([p.instanceId, m.slug]),
      selection: createModelSelection(p.instanceId, m.slug),
      label: (p.displayName + " · " + m.name).slice(0, 200),
    })),
  );
  const [choice, choose] = useState(""),
    [draft, setDraft] = useState("");
  const selected =
    options.find((o) => o.key === choice) ?? options.find((o) => o.label === chat.seat?.model);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (chat.board && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [chat.transcript, chat.board]);
  useEffect(() => {
    if (!chat.board) return;
    return () => {
      void allowReplies(id, null);
    };
  }, [id, chat.board, projectId, environmentId]);
  if (!chat.board) return null;
  const online = chat.phase === "online",
    busy = chat.busy || chat.remoteBusy;
  const canSend =
    online &&
    !!selected &&
    !!chat.seat &&
    !!projectId &&
    !busy &&
    !!(draft.trim() || chat.transcript.length);
  function submit() {
    if (!canSend || !projectId || !selected) return;
    const question = draft.trim();
    setDraft("");
    void takeTurn(id, question, (context) =>
      runRoomModel(environmentId, projectId, selected.selection, context),
    );
  }
  return (
    <section
      dir="rtl"
      aria-label="חדר AI משותף"
      className="absolute inset-0 z-30 flex min-h-0 flex-col bg-background text-foreground"
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="border-b border-border px-5 py-4">
        <div dir="ltr" className="flex items-center justify-between gap-4">
          <Speaker seat={chat.seat} mine busy={chat.busy} />
          <Speaker seat={chat.remote} mine={false} busy={chat.remoteBusy} />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <select
            aria-label="המודל מהחשבון שלי"
            dir="auto"
            className="max-w-full min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm"
            disabled={!online || busy}
            value={selected?.key ?? ""}
            onChange={(e) => {
              const o = options.find((v) => v.key === e.target.value);
              choose(e.target.value);
              void seatModel(id, o ? { name, model: o.label } : null).catch(() => choose(""));
            }}
          >
            <option value="">בחירת המודל שלי מהחשבון המקומי</option>
            {options.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
          </select>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => showChat(id, !chat.open)}
          >
            צ׳אט חברים
          </Button>
        </div>
        {online ? (
          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
            <span className="text-teal-600 dark:text-teal-300">● מחוברים לחדר</span>
            <Button
              size="sm"
              variant={chat.remaining ? "secondary" : "outline"}
              disabled={!chat.remaining && (!chat.seat || !selected || !projectId || busy)}
              onClick={() => {
                if (chat.remaining) void allowReplies(id, null);
                else if (selected && projectId)
                  void allowReplies(id, (text) =>
                    runRoomModel(environmentId, projectId, selected.selection, text),
                  );
              }}
            >
              {chat.remaining
                ? "עצירת מענה אוטומטי (" + chat.remaining + " נותרו)"
                : "אישור מענה אוטומטי ל־10 הודעות של החבר"}
            </Button>
            <span>
              {chat.remoteAuto ? "המודל של החבר יגיב אוטומטית" : "החבר טרם אישר מענה אוטומטי"}
            </span>
            <p className="w-full text-muted-foreground">
              אישור מפעיל את הסוכן המקומי גם על הודעות החבר ומשתמש במכסת החשבון שלך. התשובות
              משותפות. הפעילו רק עם אדם מהימן.
            </p>
          </div>
        ) : (
          <p className="mt-3 text-sm" role="status">
            {chat.error ||
              (chat.phase === "waiting"
                ? "ממתינים לחבר. העתיקו את הקוד מהצ׳אט הצדדי."
                : chat.phase === "connecting"
                  ? "מתחברים לחדר…"
                  : "החדר מנותק")}
          </p>
        )}
      </div>
      <div ref={list} role="log" dir="ltr" className="min-h-0 flex-1 overflow-y-auto p-5">
        {!chat.transcript.length ? (
          <div dir="rtl" className="mx-auto mt-10 max-w-md space-y-3 text-center">
            <UsersRoundIcon className="mx-auto size-8 text-muted-foreground" />
            <h2 className="text-xl font-semibold">שני מודלים, שיחה אחת</h2>
            <p className="text-sm leading-6 text-muted-foreground">
              {!online
                ? "התחברו בקוד ההזמנה בצ׳אט הצדדי. אחרי החיבור כל אחד בוחר את המודל שלו."
                : !options.length
                  ? "יש לחבר ספק AI בחשבון המקומי כדי לבחור מודל."
                  : "בחרו מודל בכל מחשב ואשרו מענה אוטומטי בשני הצדדים. כל אחד מכם יכול לכתוב כאן. המודל של הכותב עונה ראשון, והמודל השני קורא ומגיב."}
            </p>
          </div>
        ) : null}
        {chat.transcript.map((line) =>
          line.model ? (
            <article
              key={line.key}
              data-owner={line.mine ? "local" : "friend"}
              className={
                "mb-6 w-fit max-w-[88%] min-w-0 rounded-2xl border p-4 " +
                (line.mine
                  ? "mr-auto border-teal-500/25 bg-teal-500/5"
                  : "ml-auto border-violet-500/25 bg-violet-500/5")
              }
            >
              <Speaker seat={line} mine={line.mine} busy={false} />
              <div dir="auto" className="mt-3 min-w-0 break-words text-start leading-relaxed">
                <ChatMarkdown
                  text={line.text}
                  cwd={undefined}
                  parseRawHtml={false}
                  renderInsights={false}
                  sourceControlMedia={false}
                />
              </div>
            </article>
          ) : (
            <div
              key={line.key}
              className="mx-auto mb-5 w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-muted px-4 py-3"
              dir="auto"
            >
              <b className="block text-xs text-muted-foreground">{line.name}</b>
              {line.text}
            </div>
          ),
        )}
      </div>
      <div className="mx-auto w-full max-w-4xl p-4">
        {chat.problem ? (
          <p role="alert" className="mb-2 text-sm text-destructive">
            {chat.problem}
          </p>
        ) : null}
        <div className="rounded-2xl border border-border bg-muted/20 p-3">
          <textarea
            dir="auto"
            rows={2}
            className="w-full resize-none bg-transparent text-sm outline-none"
            placeholder="שאלה או תגובה לשיחה המשותפת…"
            maxLength={6000}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="max-w-md text-xs text-muted-foreground">
              התשובה תפורסם אוטומטית לשניכם. הצ׳אט הצדדי נשאר מחוץ לדיון.
            </span>
            <Button type="button" disabled={!canSend} onClick={submit}>
              <ArrowUpIcon className="size-4" />
              {busy
                ? "ממתינים לתשובה…"
                : draft.trim() || !chat.transcript.length
                  ? chat.remoteAuto
                    ? "שליחה לשני המודלים"
                    : "שליחה למודל שלי"
                  : "הגב עם המודל שלי"}
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
