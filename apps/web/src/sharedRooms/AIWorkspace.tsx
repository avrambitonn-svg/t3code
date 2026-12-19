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
  setPaused,
  type Phase,
  seatTeam,
  sendDuringTurn,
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
  });
  const update = (next: TeamSeat[]) => {
    setFocus("");
    setNote("");
    void seatTeam(id, next, run).catch(() => setNote("החיבור נקטע"));
  };
  const onePerProvider = providers.filter(isProviderInstancePickerReady).flatMap((p) => {
    const o = options.find((x) => x.selection.instanceId === p.instanceId);
    return o ? [member(o)] : [];
  });
  function save() {
    try {
      localStorage.setItem(presetKey, JSON.stringify(roster.map(({ key }) => ({ key }))));
      setNote("ההרכב נשמר במחשב הזה");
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
        return o ? [member(o)] : [];
      });
      if (next.length !== saved.length)
        return setNote("חלק מהסוכנים אינם זמינים. ההרכב הנוכחי נשאר ללא שינוי");
      update(next);
    } catch {
      setNote("טעינת ההרכב נכשלה");
    }
  }
  function run(
    context: string,
    seat: TeamSeat,
    signal: AbortSignal,
    progress: (phase: Phase) => void,
  ) {
    const o = options.find((x) => x.key === seat.key);
    if (!o || !projectId) throw Error("missing model");
    return runRoomModel(environmentId, projectId, o.selection, context, seat, signal, progress);
  }
  useEffect(() => {
    if (room.draftId && room.memberEnvironmentIds.length === 1) void restoreRoom(id);
  }, [id, room.draftId, room.memberEnvironmentIds.length]);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (chat.board && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [chat.transcript, chat.board]);
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const started = chat.transcript.length > chat.start;
  const showTeam = expanded ?? (!started && !chat.busy);
  useEffect(() => {
    if (started || chat.busy) setExpanded(false);
  }, [started, chat.busy]);
  if (!chat.board) return null;
  const online = chat.phase === "online",
    busy = chat.busy || chat.remoteBusy;
  const locked = !online || busy || chat.updating;
  const hasMessages = chat.transcript.length > chat.start;
  const summarizer = roster.find((x) => x.key === focus);
  const canSend =
    online &&
    !chat.paused &&
    (busy || (chat.remoteTeam.length > 0 && chat.remoteAuto && chat.compatible)) &&
    (busy
      ? !!draft.trim()
      : !chat.updating && !!projectId && roster.length > 0 && !!(draft.trim() || hasMessages));
  function mention(seat: Seat) {
    setDraft((old) => old + (old ? "\n" : "") + "@" + seat.model + " (" + seat.name + ") ");
    editor.current?.focus();
  }
  function submit() {
    if (!canSend) return;
    const question = draft.trim();
    setDraft("");
    if (busy) {
      void sendDuringTurn(id, name, question).then((sent) => {
        if (!sent) setDraft((old) => [question, old].filter(Boolean).join("\n"));
      });
      return;
    }
    void takeTurn(id, question || "המשיכו את הדיון והתייחסו לתשובות האחרונות.", run);
  }
  return (
    <section
      dir="rtl"
      data-shared-board=""
      aria-label="חדר AI משותף"
      className="absolute inset-0 z-30 flex min-h-0 flex-col bg-background text-foreground"
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="shrink-0 border-b border-border px-4 py-2" data-room-panel="">
        <div className="flex flex-wrap items-center gap-2">
          <strong className="me-auto truncate">{room.title}</strong>
          {online ? (
            <Button
              type="button"
              size="sm"
              variant={chat.paused ? "default" : "outline"}
              onClick={() => void setPaused(id, !chat.paused)}
            >
              {chat.paused ? "חידוש" : "סיום"}
            </Button>
          ) : null}
          <span className="text-xs text-muted-foreground">
            {online ? (chat.remoteTeam.length ? "מחוברים" : "ממתינים לבחירת סוכנים אצל החבר") : ""}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-expanded={showTeam}
            onClick={() => setExpanded(!showTeam)}
          >
            {showTeam ? "סגירת ההרכב" : "הרכב הסוכנים"} · {roster.length + chat.remoteTeam.length}{" "}
            {showTeam ? "⌃" : "⌄"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => showChat(id, !chat.open)}
          >
            {online ? "צ׳אט חברים" : "חיבור לחבר"}
          </Button>
        </div>
        {showTeam ? (
          <div className="max-h-[32dvh] overflow-y-auto">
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
                    <option
                      key={o.key}
                      disabled={roster.some((x) => x.key === o.key)}
                      value={o.key}
                    >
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
                <Button
                  size="sm"
                  variant="outline"
                  disabled={locked || !roster.length}
                  onClick={save}
                >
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
                <span>
                  הוספת סוכנים מפעילה מענה אוטומטי גם להודעות החבר, על חשבונך, עד סיום או ניתוק.
                  הפעילו רק עם אדם מהימן.
                </span>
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
        ) : null}
        {chat.roundStatus ? (
          <div className="flex flex-wrap items-center gap-2 py-1 text-xs" role="status">
            <bdi className="text-teal-600 dark:text-teal-300">{chat.roundStatus}</bdi>
          </div>
        ) : null}
        {online && chat.paused ? (
          <p role="status">הצוות שלך מושהה עד לחיצה על חידוש</p>
        ) : online && chat.remoteTeam.length > 0 && !chat.remoteAuto ? (
          <p role="status">
            {chat.compatible ? "הצוות של החבר מושהה או עדיין מתחבר" : "החבר צריך לעדכן את יחד"}
          </p>
        ) : null}
        {!showTeam && !online ? (
          <p className="text-xs">{chat.error || "החדר מנותק · לחצו על חיבור לחבר"}</p>
        ) : null}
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
                  : "כתבו בשיחה מה התפקיד של כל סוכן. לחצו על @ כדי לבחור סוכן. בסבב משותף הסוכנים משני הצדדים עונים לסירוגין, עם תגובה חוזרת של הסוכן הראשון כשנדרש."}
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
              {line.contextKeys?.length ? (
                <details dir="rtl" className="mt-2 text-xs text-muted-foreground">
                  <summary className="cursor-pointer">
                    נשלחו לסוכן {line.contextKeys.length} הודעות מהדיון
                  </summary>
                  {chat.transcript
                    .filter((x) => line.contextKeys?.includes(x.key))
                    .map((x) => (
                      <div key={x.key} className="mt-1 truncate">
                        <bdi>
                          {x.name} · {x.model || "הודעה"}
                        </bdi>{" "}
                        — {x.text.slice(0, 90)}
                      </div>
                    ))}
                </details>
              ) : null}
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
              {line.interjection ? (
                <span className="block text-xs text-muted-foreground">
                  {chat.transcript.some((x) => x.model && x.contextKeys?.includes(line.key))
                    ? "נכללה בהקשר שנשלח לסוכן"
                    : "ממתינה לתור הבא"}
                </span>
              ) : null}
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
        {online && roster.length && !busy ? (
          <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
            <select
              aria-label="בחירת מסכם בלבד"
              className="min-w-0 max-w-full rounded-lg border border-border bg-background p-2"
              value={focus}
              disabled={locked}
              onChange={(e) => setFocus(e.target.value)}
            >
              <option value="">מסכם · הסוכן האחרון</option>
              {roster.map((x) => (
                <option key={x.key} value={x.key}>
                  מסכם · {x.model}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              variant="outline"
              disabled={locked || chat.paused || !hasMessages || !projectId}
              onClick={() => {
                const agent = summarizer ?? roster.at(-1);
                if (agent) void takeTurn(id, "", run, false, { ...agent, role: "merge" });
              }}
            >
              איחוד תשובות ומחלוקות
            </Button>
          </div>
        ) : null}
        {online ? (
          <div
            className="mb-1 flex gap-1 overflow-x-auto py-1"
            aria-label="מצב הסוכנים וסדר התורות"
          >
            {(chat.track.length
              ? chat.track
              : [...roster, ...chat.remoteTeam].map((_, i) => ({
                  mine: i < roster.length,
                  index: i < roster.length ? i : i - roster.length,
                  state: "ready" as const,
                }))
            ).map((turn, i) => {
              const seat = turn.mine ? roster[turn.index] : chat.remoteTeam[turn.index];
              if (!seat) return null;
              const active = ["starting", "running", "waiting", "remote"].includes(turn.state);
              const label = {
                starting: "מתחבר לספק",
                running: "מכין תשובה",
                waiting: "ממתין לספק או לקלט",
                remote: "ממתין למחשב השני",
                queued: "בתור",
                done: "סיים",
                failed: "נכשל",
                stopped: "נעצר",
                ready: "מוכן",
              }[turn.state];
              return (
                <button
                  type="button"
                  key={i}
                  ref={
                    active
                      ? (node) => {
                          node?.scrollIntoView({ block: "nearest", inline: "nearest" });
                        }
                      : undefined
                  }
                  title={"אזכור " + seat.model}
                  onClick={() => mention(seat)}
                  className={
                    "shrink-0 rounded-xl border px-3 py-1 text-start text-xs " +
                    (active
                      ? "border-teal-500 bg-teal-500/10"
                      : turn.state === "failed"
                        ? "border-destructive"
                        : "border-border bg-muted/30")
                  }
                >
                  <bdi className="block max-w-52 truncate font-medium">
                    {i + 1}. @{seat.model}
                  </bdi>
                  <span
                    className={
                      active ? "text-teal-600 dark:text-teal-300" : "text-muted-foreground"
                    }
                  >
                    <bdi>{seat.name}</bdi> · {active ? "● " : ""}
                    {chat.paused && turn.mine ? "מושהה" : label}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}
        <div className="rounded-2xl border border-border bg-muted/20 p-3" data-room-composer="">
          <textarea
            ref={editor}
            dir="auto"
            rows={2}
            className="w-full resize-none bg-transparent text-sm outline-none"
            placeholder={
              busy
                ? "כתבו עכשיו · ההודעה תיכלל בתור הבא"
                : "כתבו הודעה או הגדירו לכל סוכן תפקיד בשיחה…"
            }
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
              {busy
                ? "ההודעה נשלחת מיד · הודעות בזמן הסבב ירוכזו לסבב המשך"
                : chat.remoteTeam.length
                  ? "תורות בין הצוותים · עד " +
                    (roster.length +
                      chat.remoteTeam.length +
                      Number(roster.length <= chat.remoteTeam.length)) +
                    " תשובות בסבב"
                  : "ממתינים שהחבר יוסיף סוכנים"}
            </span>
            <Button type="button" disabled={!canSend} onClick={submit}>
              <ArrowUpIcon className="size-4" />
              {busy
                ? "שליחה לדיון"
                : draft.trim() || !hasMessages
                  ? "שליחה לכל הסוכנים"
                  : "המשך עם שני הצוותים"}
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
