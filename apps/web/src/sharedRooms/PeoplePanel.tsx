import { useState, useRef, useEffect } from "react";
import { MessageCircleIcon, XIcon, SendIcon } from "lucide-react";
import { Button } from "../components/ui/button";
import { disconnectChat, pairChat, sendChat, showChat, useSideChat } from "./sideChat";
import { useSharedRoomStore, type SharedRoomRecord } from "./sharedRoomStore";
import { usePrimaryEnvironmentId } from "../state/environments";

export function PeopleButton({ id }: { id: string }) {
  const chat = useSideChat(id);
  return (
    <Button
      type="button"
      size="xs"
      variant="outline"
      aria-expanded={chat.open}
      onClick={() => showChat(id, !chat.open)}
    >
      <MessageCircleIcon className="size-4" />
      צ׳אט חברים
      {chat.unread > 0 ? (
        <span className="rounded-full bg-primary px-1.5 text-primary-foreground">
          {chat.unread}
        </span>
      ) : null}
    </Button>
  );
}
export function PeoplePanel({
  room,
  lastReply,
}: {
  room: SharedRoomRecord;
  lastReply?: string | undefined;
}) {
  const id = room.roomId,
    chat = useSideChat(id);
  const env = usePrimaryEnvironmentId();
  const username = useSharedRoomStore((s) => s.selfUsername);
  const name = username.trim() || (env && room.membersSnapshot[env]?.username) || "חבר";
  const [draft, setDraft] = useState(""),
    [code, setCode] = useState(""),
    [copied, setCopied] = useState("");
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (chat.open) bottom.current?.scrollIntoView({ block: "nearest" });
  }, [chat.lines, chat.open]);
  if (!chat.open) return null;
  const online = chat.phase === "online";
  const submit = async () => {
    if (await sendChat(id, name, draft.trim()))
      setDraft((previous) => (previous === draft ? "" : previous));
  };
  return (
    <aside
      dir="rtl"
      aria-label="צ׳אט חברים"
      className="flex w-80 shrink-0 flex-col border-l border-border bg-background text-sm text-foreground max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:z-30 max-lg:max-w-full max-lg:shadow-xl"
      style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
    >
      <div className="flex items-center gap-2 border-b border-border p-3">
        <MessageCircleIcon className="size-4" />
        <strong>צ׳אט חברים</strong>
        <span className={online ? "text-xs text-emerald-500" : "text-xs text-muted-foreground"}>
          {online ? "● מחוברים" : "ממתינים לחיבור"}
        </span>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          className="ms-auto"
          aria-label="סגירה"
          onClick={() => showChat(id, false)}
        >
          <XIcon />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <p className="mb-4 text-xs leading-relaxed text-muted-foreground">
          רק לשניכם. ההודעות לא נשלחות למודלים ונשמרות במחשב הזה.
        </p>
        {!online ? (
          <div className="mb-4 space-y-3 rounded-xl border border-border bg-muted/25 p-3 text-xs leading-relaxed">
            <strong>חיבור בקוד אחד</strong>
            {chat.phase === "idle" ? (
              <>
                <p>אחד מכם יוצר קוד ושולח אותו לחבר. החבר מדביק את הקוד ולוחץ על חיבור.</p>
                <p>
                  קוד YR לרשתות שונות מעביר תוכן מוצפן דרך שירות EMQX הציבורי שרואה נתוני חיבור.
                </p>
                <Button size="sm" onClick={() => void pairChat(id, undefined, true)}>
                  יצירת קוד דרך האינטרנט
                </Button>{" "}
                <Button size="sm" onClick={() => void pairChat(id)}>
                  חיבור ישיר (PeerJS)
                </Button>
                <div className="flex gap-1">
                  <input
                    className="min-w-0 flex-1 rounded-md border border-border bg-background p-2"
                    dir="ltr"
                    value={code}
                    placeholder="YR-… / YH-…"
                    onChange={(e) => setCode(e.target.value)}
                  />
                  <Button size="sm" disabled={!code.trim()} onClick={() => void pairChat(id, code)}>
                    חיבור
                  </Button>
                </div>
              </>
            ) : null}
            {chat.phase === "connecting" ? <p>מתחברים…</p> : null}
            {chat.code ? (
              <>
                <p>
                  שתפו את הקוד רק עם החבר. לאחר ניתוק אפשר לחזור בקוד YR כל עוד החדר ממתין, עד עשר
                  דקות.
                </p>
                <input
                  className="w-full rounded-md border border-border p-2"
                  dir="ltr"
                  readOnly
                  value={chat.code}
                  onFocus={(e) => e.target.select()}
                />
                <Button
                  size="sm"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(chat.code);
                      setCopied(chat.code);
                    } catch {
                      setCopied("");
                    }
                  }}
                >
                  {copied === chat.code ? "הועתק" : "העתקת קוד"}
                </Button>
              </>
            ) : null}
            {chat.error ? (
              <p role="alert" className="text-destructive">
                {chat.error}
              </p>
            ) : null}
            {chat.phase !== "idle" ? (
              <Button size="xs" variant="ghost" onClick={() => disconnectChat(id)}>
                ביטול חיבור
              </Button>
            ) : null}
          </div>
        ) : null}
        {online && chat.code ? (
          <Button
            size="xs"
            variant="outline"
            onClick={async () => {
              await navigator.clipboard.writeText(chat.code);
              setCopied(chat.code);
            }}
          >
            {copied === chat.code ? "הקוד הועתק" : "העתקת קוד לחזרה"}
          </Button>
        ) : null}
        <div role="log" aria-live="polite" className="flex flex-col gap-3">
          {chat.lines.map((m, i) => (
            <div
              key={m.time + "-" + i}
              className={
                "max-w-[88%] rounded-xl px-3 py-2 " +
                (m.mine ? "self-start bg-primary/15" : "self-end bg-muted")
              }
            >
              <div className="mb-1 flex items-center gap-3 text-xs text-muted-foreground">
                <b>{m.mine ? "אני" : m.name}</b>
                {new Date(m.time).toLocaleTimeString("he", { hour: "2-digit", minute: "2-digit" })}
              </div>
              <div dir="auto" className="whitespace-pre-wrap break-words">
                {m.text}
              </div>
            </div>
          ))}
        </div>
        <div ref={bottom} />
      </div>
      <div className="border-t border-border p-3">
        {online && lastReply && !draft ? (
          <Button variant="ghost" size="xs" className="mb-2" onClick={() => setDraft(lastReply)}>
            הוספת תשובת ה־AI האחרונה לטיוטה
          </Button>
        ) : null}
        {draft.length > 2000 ? (
          <p role="alert" className="text-xs text-destructive">
            קצרו את ההודעה ל־2,000 תווים לפני השליחה
          </p>
        ) : null}
        <div className="flex items-end gap-2 rounded-xl border border-border p-2">
          <textarea
            rows={2}
            maxLength={2000}
            dir="auto"
            placeholder="הודעה לחבר…"
            className="min-w-0 flex-1 resize-none bg-transparent outline-none"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <Button
            size="icon-sm"
            aria-label="שליחה לחבר"
            disabled={!online || !draft.trim() || draft.length > 2000}
            onClick={submit}
          >
            <SendIcon />
          </Button>
        </div>
        {online ? (
          <Button size="xs" variant="ghost" onClick={() => disconnectChat(id)}>
            יציאה מהחדר
          </Button>
        ) : null}
      </div>
    </aside>
  );
}
