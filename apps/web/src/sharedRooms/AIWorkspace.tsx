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
  seatTeam,
  roles,
  restoreRoom,
  type TeamSeat,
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
          {seat?.role ? " · " + roles[seat.role] : null}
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
  const [draft, setDraft] = useState("");
  const [focus, setFocus] = useState("");
  const [note, setNote] = useState("");
  const roster = chat.team;
  const presetKey = "yachad.local-team.v1." + environmentId;
  const member = (o: (typeof options)[number]): TeamSeat => ({
    key: o.key,
    name,
    model: o.label,
    role: "general",
  });
  const update = (next: TeamSeat[]) => {
    setFocus("");
    setNote("");
    void seatTeam(id, next).catch(() => setNote("החיבור נקטע"));
  };
  const onePerProvider = providers.filter(isProviderInstancePickerReady).flatMap((p) => {
    const o = options.find((x) => x.selection.instanceId === p.instanceId);
    return o ? [member(o)] : [];
  });
  function save() {
    try {
      localStorage.setItem(
        presetKey,
        JSON.stringify(roster.map(({ key, role }) => ({ key, role }))),
      );
      setNote("ההרכב והתפקידים נשמרו במחשב הזה");
    } catch {
      setNote("השמירה נכשלה");
    }
  }
  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(presetKey) ?? "[]") as TeamSeat[];
      if (!saved.length) return setNote("טרם נשמר הרכב");
      const next = saved.flatMap((item) => {
        const o = options.find((x) => x.key === item.key);
        return o && item.role && Object.hasOwn(roles, item.role)
          ? [{ ...member(o), role: item.role }]
          : [];
      });
      if (next.length !== saved.length)
        return setNote("חלק מהסוכנים אינם זמינים. ההרכב הנוכחי נשאר ללא שינוי");
      update(next);
    } catch {
      setNote("טעינת ההרכב נכשלה");
    }
  }
  function run(context: string, seat: TeamSeat) {
    const o = options.find((x) => x.key === seat.key);
    if (!o || !projectId) throw Error("missing model");
    return runRoomModel(environmentId, projectId, o.selection, context);
  }
  useEffect(() => {
    if (room.draftId && room.memberEnvironmentIds.length === 1) void restoreRoom(id);
  }, [id, room.draftId, room.memberEnvironmentIds.length]);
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
  const locked = !online || busy || chat.updating;
  const hasMessages = chat.transcript.length > chat.start;
  const target = roster.find((x) => x.key === focus);
  const canSend = !locked && !!projectId && roster.length > 0 && !!(draft.trim() || hasMessages);
  function submit() {
    if (!canSend) return;
    const question = draft.trim();
    setDraft("");
    void takeTurn(id, question, run, false, target);
  }
  return (
    <section
      dir="rtl"
      data-shared-board=""
      aria-label="חדר AI משותף"
      className="absolute inset-0 z-30 flex min-h-0 flex-col bg-background text-foreground"
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div
        className="max-h-[43%] shrink-0 overflow-auto border-b border-border px-5 py-3"
        data-room-panel=""
      >
        <div className="flex flex-wrap items-center gap-2">
          <strong className="me-auto truncate">{room.title}</strong>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => showChat(id, !chat.open)}
          >
            {online ? "צ׳אט חברים" : "חיבור לחבר"}
          </Button>
        </div>
        <div dir="ltr" className="mt-3 grid grid-cols-2 items-start gap-3">
          {[true, false].map((mine) => {
            const team = mine ? roster : chat.remoteTeam;
            return (
              <div key={String(mine)} className="min-w-0 space-y-2">
                {!team.length ? (
                  <Speaker seat={null} mine={mine} busy={false} />
                ) : (
                  team.map((seat, i) => (
                    <div
                      key={i}
                      className="flex flex-wrap items-center gap-1 rounded-xl border border-border/60 bg-card/40 p-2"
                    >
                      <Speaker
                        seat={seat}
                        mine={mine}
                        busy={mine ? chat.active === i : chat.remoteActive === i}
                      />
                      {mine ? (
                        <div className="flex items-center gap-1 text-xs">
                          <select
                            aria-label={"תפקיד " + seat.model}
                            className="rounded-md bg-background p-1"
                            disabled={locked}
                            value={seat.role ?? "general"}
                            onChange={(e) =>
                              update(
                                roster.map((m, j) =>
                                  i === j
                                    ? { ...m, role: e.target.value as keyof typeof roles }
                                    : m,
                                ),
                              )
                            }
                          >
                            {Object.entries(roles).map(([key, label]) => (
                              <option key={key} value={key}>
                                {label}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={locked || !i}
                            className="px-1 disabled:opacity-25"
                            aria-label={"הקדמה בסדר " + seat.model}
                            onClick={() => {
                              const next = roster.slice();
                              next.splice(i - 1, 0, ...next.splice(i, 1));
                              update(next);
                            }}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            disabled={locked}
                            className="px-1"
                            aria-label={"הסרת " + seat.model}
                            onClick={() => update(roster.filter((_, j) => i !== j))}
                          >
                            ✕
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ))
                )}
              </div>
            );
          })}
        </div>
        {online ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            <select
              className="min-w-0 max-w-full flex-1 rounded-lg border border-border bg-background p-2"
              disabled={locked}
              aria-label="הוספת סוכן"
              value=""
              onChange={(e) => {
                const o = options.find((x) => x.key === e.target.value);
                if (o) update([...roster, member(o)]);
              }}
            >
              <option value="">＋ הוספת סוכן או מודל</option>
              {options.map((o) => (
                <option key={o.key} disabled={roster.some((x) => x.key === o.key)} value={o.key}>
                  {o.label}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              variant="outline"
              disabled={locked || !onePerProvider.length}
              onClick={() =>
                update([
                  ...roster,
                  ...onePerProvider.filter(
                    (x) => !roster.some((m) => JSON.parse(m.key)[0] === JSON.parse(x.key)[0]),
                  ),
                ])
              }
            >
              הוספת כל הסוכנים
            </Button>
            <Button size="sm" variant="outline" disabled={locked || !roster.length} onClick={save}>
              שמירת הרכב
            </Button>
            <Button size="sm" variant="outline" disabled={locked} onClick={load}>
              טעינת הרכב
            </Button>
            {note ? <span role="status">{note}</span> : null}
          </div>
        ) : null}
        {chat.saveError ? <span role="alert">שמירת ההיסטוריה המקומית אינה זמינה</span> : null}
        {online ? (
          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
            <span className="text-teal-600 dark:text-teal-300">● מחוברים לחדר</span>
            <Button
              size="sm"
              variant={chat.remaining ? "secondary" : "outline"}
              disabled={!chat.remaining && (!chat.seat || !projectId || locked)}
              onClick={() => {
                if (chat.remaining) void allowReplies(id, null);
                else if (projectId) void allowReplies(id, run);
              }}
            >
              {chat.remaining
                ? "עצירת מענה אוטומטי (" + chat.remaining + " נותרו)"
                : "אישור מענה אוטומטי ל־10 הודעות של החבר"}
            </Button>
            <span>
              {chat.remoteAuto ? "הצוות של החבר יגיב אוטומטית" : "החבר טרם אישר מענה אוטומטי"}
            </span>
            <p className="w-full text-muted-foreground">
              כל סבב מפעיל את כל הסוכנים שבחרת לפי הסדר גם על הודעות החבר ומשתמש במכסת החשבון שלך.
              התשובות משותפות. הפעילו רק עם אדם מהימן.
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
            <h2 className="text-xl font-semibold">כל הצוות בשיחה אחת</h2>
            <p className="text-sm leading-6 text-muted-foreground">
              {!online
                ? "התחברו בקוד ההזמנה בצ׳אט הצדדי. אחרי החיבור כל אחד מוסיף את הסוכנים שלו."
                : !options.length
                  ? "יש לחבר ספק AI בחשבון המקומי כדי לבחור מודל."
                  : "בחרו סוכנים ותפקידים. כל סוכן קורא את התשובות הקודמות. הצוות של מי שכתב מתחיל, ואז הצוות השני מגיב אם אישר מענה אוטומטי."}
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
              <button
                type="button"
                className="mt-2 text-xs text-muted-foreground hover:text-foreground"
                onClick={() =>
                  setDraft((prev) =>
                    (prev + "\n" + line.name + " · " + line.model + "\n" + line.text)
                      .trim()
                      .slice(0, 6000),
                  )
                }
              >
                הוספה לטיוטה
              </button>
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
        {chat.start > 0 ? (
          <p className="mb-2 text-xs text-muted-foreground">
            היסטוריה קודמת מוצגת אצלך בלבד. כדי להמשיך ממנה, העתיקו את הקטע הרצוי להודעה חדשה.
          </p>
        ) : null}
        {online && roster.length ? (
          <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
            <select
              aria-label="יעד ההודעה"
              className="min-w-0 max-w-full rounded-lg border border-border bg-background p-2"
              value={focus}
              disabled={locked}
              onChange={(e) => setFocus(e.target.value)}
            >
              <option value="">
                כל הצוות · {roster.length + (chat.remoteAuto ? chat.remoteTeam.length : 0)} סוכנים
              </option>
              {roster.map((x) => (
                <option key={x.key} value={x.key}>
                  רק {x.model}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              variant="outline"
              disabled={locked || !hasMessages || !projectId}
              onClick={() => {
                const agent = target ?? roster.find((x) => x.role === "merge") ?? roster.at(-1);
                if (agent) void takeTurn(id, "", run, false, { ...agent, role: "merge" });
              }}
            >
              איחוד תשובות ומחלוקות
            </Button>
          </div>
        ) : null}
        <div className="rounded-2xl border border-border bg-muted/20 p-3" data-room-composer="">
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
                : target
                  ? "שליחה לסוכן"
                  : draft.trim() || !hasMessages
                    ? "שליחה לצוות"
                    : "המשך עם הצוות שלי"}
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
