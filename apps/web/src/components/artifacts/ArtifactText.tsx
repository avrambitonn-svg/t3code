import {
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  type AssistantCitation,
  type ScopedThreadRef,
  type ThreadId,
  type WorkingArtifact,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, MessageSquareQuoteIcon, MessagesSquareIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useComposerHandleContext } from "../../composerHandleContext";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import {
  captureAssistantTextSelection,
  resolveAssistantCitationRange,
  type AssistantTextSelector,
} from "../../lib/assistantTextSelection";
import { RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY } from "../../rightPanelLayout";
import { useRightPanelStore } from "../../rightPanelStore";
import ChatMarkdown from "../ChatMarkdown";
import { observeAssistantCitationCommentSource } from "../chat/AssistantCitationSource";
import {
  handleSideChatMenuKeyDown,
  quoteCitationToOpenSideChat,
  useOpenSideChats,
} from "../chat/openSideChats";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

/** Keep the existing highlighter without letting a backtick run end the source block. */
function sourceBlock(text: string, language: string) {
  let width = 3;
  for (const run of text.matchAll(/`+/g)) width = Math.max(width, run[0].length + 1);
  const fence = "`".repeat(width);
  return `${fence}${language}\n${text}\n${fence}`;
}

/** Keyed by version and view: a selection can never carry over to another source. */
export function ArtifactText({
  threadRef,
  version,
  text,
  language,
  view,
  citation,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly version: WorkingArtifact | null;
  readonly text: string;
  readonly language: string;
  readonly view: "preview" | "code";
  readonly citation: AssistantCitation | null;
}) {
  const gt = useGT();
  const composer = useComposerHandleContext();
  const isSheet = useMediaQuery(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY);
  const viewportRef = useRef<HTMLDivElement>(null);
  const sourceRef = useRef<HTMLDivElement>(null);
  const sideChatTriggerRef = useRef<HTMLButtonElement>(null);
  const sideChatMenuRef = useRef<HTMLDivElement>(null);
  const openSideChats = useOpenSideChats(threadRef);
  const [selection, setSelection] = useState<AssistantTextSelector | null>(null);
  const [sideChatChooserOpen, setSideChatChooserOpen] = useState(false);
  const [missing, setMissing] = useState(false);
  const canReview = Boolean(version && composer);
  const canQuoteToSideChat = Boolean(version && openSideChats.length > 0);
  const canSelect = canReview || canQuoteToSideChat;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- track native selection handles, including touch selection changes after pointer-up
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!canSelect || !viewport) return;
    const doc = viewport.ownerDocument;
    const read = () => {
      const native = doc.getSelection();
      const captured =
        native?.anchorNode && viewport.contains(native.anchorNode)
          ? captureAssistantTextSelection(viewport, native)
          : null;
      if (captured?.source === sourceRef.current) setSelection(captured.selector);
      else if (
        !viewport.parentElement?.contains(doc.activeElement) ||
        viewport.contains(doc.activeElement)
      ) {
        setSideChatChooserOpen(false);
        setSelection(null);
      }
    };
    doc.addEventListener("selectionchange", read);
    return () => doc.removeEventListener("selectionchange", read);
  }, [canSelect]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a quote link scrolls only the artifact viewport and highlights its original rendered range
  useEffect(() => {
    const viewport = viewportRef.current;
    const source = sourceRef.current;
    if (!citation || !source || !viewport) return;
    const range = resolveAssistantCitationRange(source, citation);
    if (!range) {
      setMissing(true);
      return;
    }
    viewport.scrollTop +=
      range.getBoundingClientRect().top -
      viewport.getBoundingClientRect().top -
      viewport.clientHeight / 3;
    return observeAssistantCitationCommentSource({
      anchor: { source, viewport, range },
      citation,
      onUnavailable: () => setMissing(true),
    });
  }, [citation]);

  function review() {
    if (!selection || !version) return;
    const { messageId, fence, digest } = version;
    const inserted = composer?.current?.prepareArtifactReview({
      version: 1,
      ...threadRef,
      messageId,
      ...selection,
      artifact: { fence, digest, view },
    });
    if (!inserted) {
      toastManager.add({ type: "warning", title: gt`The composer is unavailable for review` });
      return;
    }
    viewportRef.current?.ownerDocument.getSelection()?.removeAllRanges();
    setSelection(null);
    if (isSheet) useRightPanelStore.getState().close(threadRef);
  }

  function quoteToSideChat(targetThreadId: ThreadId) {
    if (!selection || !version) return;
    const { messageId, fence, digest } = version;
    quoteCitationToOpenSideChat(threadRef, targetThreadId, {
      version: 1,
      ...threadRef,
      messageId,
      ...selection,
      artifact: { fence, digest, view },
    });
    viewportRef.current?.ownerDocument.getSelection()?.removeAllRanges();
    setSideChatChooserOpen(false);
    setSelection(null);
  }

  const tooLong = selection && selection.text.length > ASSISTANT_CITATION_MAX_TEXT_LENGTH;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        ref={viewportRef}
        data-artifact-code={view === "code" ? "" : undefined}
        className="min-h-0 flex-1 overflow-auto px-4 py-3"
      >
        <div
          ref={sourceRef}
          data-assistant-citation-source={version?.messageId}
          className="select-text"
        >
          {view === "preview" ? (
            <ChatMarkdown text={text} cwd={undefined} parseRawHtml={false} />
          ) : language !== "md" ? (
            <ChatMarkdown text={sourceBlock(text, language)} cwd={undefined} />
          ) : (
            <pre
              dir="auto"
              className="font-mono text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere"
            >
              {text}
            </pre>
          )}
        </div>
      </div>
      {missing ? (
        <p role="status" className="px-3 py-2 text-xs text-muted-foreground">
          <T>Could not locate the quoted passage in this version.</T>
        </p>
      ) : null}
      {canSelect ? (
        <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-2 border-t border-border px-3 py-2">
          <span role="status" className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {tooLong ? (
              <T>Select a shorter passage.</T>
            ) : selection ? (
              <bdi>{selection.text}</bdi>
            ) : (
              <T>Select text to ask an agent for feedback.</T>
            )}
          </span>
          {selection && !tooLong ? (
            <div className="flex shrink-0 items-center gap-1.5">
              {canQuoteToSideChat ? (
                openSideChats.length === 1 ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    data-artifact-quote-to-side-chat
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => quoteToSideChat(openSideChats[0]!.threadId)}
                  >
                    <MessagesSquareIcon className="size-3.5" />
                    <T>Quote to side chat</T>
                  </Button>
                ) : (
                  <div
                    className="relative"
                    onKeyDown={(event) => {
                      if (event.key === "Escape" && sideChatChooserOpen) {
                        event.preventDefault();
                        event.stopPropagation();
                        setSideChatChooserOpen(false);
                      }
                    }}
                  >
                    <Button
                      ref={sideChatTriggerRef}
                      type="button"
                      size="xs"
                      variant="outline"
                      data-artifact-quote-to-side-chat
                      aria-expanded={sideChatChooserOpen}
                      aria-haspopup="menu"
                      onMouseDown={(event) => event.preventDefault()}
                      onKeyDown={(event) => {
                        if (event.key === "ArrowDown") {
                          event.preventDefault();
                          event.stopPropagation();
                          setSideChatChooserOpen(true);
                          requestAnimationFrame(() => {
                            sideChatMenuRef.current
                              ?.querySelector<HTMLButtonElement>('[role="menuitem"]:enabled')
                              ?.focus({ preventScroll: true });
                          });
                        }
                      }}
                      onClick={() => {
                        const nextOpen = !sideChatChooserOpen;
                        setSideChatChooserOpen(nextOpen);
                        if (nextOpen) {
                          requestAnimationFrame(() => {
                            sideChatMenuRef.current
                              ?.querySelector<HTMLButtonElement>('[role="menuitem"]:enabled')
                              ?.focus({ preventScroll: true });
                          });
                        }
                      }}
                    >
                      <MessagesSquareIcon className="size-3.5" />
                      <T>Quote to side chat</T>
                      <ChevronDownIcon className="size-3" />
                    </Button>
                    {sideChatChooserOpen ? (
                      <div
                        ref={sideChatMenuRef}
                        role="menu"
                        aria-label={gt`Choose side chat`}
                        onMouseDown={(event) => event.preventDefault()}
                        onKeyDown={(event) =>
                          handleSideChatMenuKeyDown(event, {
                            onClose: () => setSideChatChooserOpen(false),
                            returnFocusTo: sideChatTriggerRef.current,
                          })
                        }
                        className="absolute end-0 bottom-full z-20 mb-1 flex min-w-44 flex-col gap-0.5 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg"
                      >
                        {openSideChats.map((target) => (
                          <Button
                            key={target.threadId}
                            type="button"
                            role="menuitem"
                            size="xs"
                            variant="ghost"
                            data-quote-side-chat-option={target.threadId}
                            className="justify-start text-start"
                            onClick={() => quoteToSideChat(target.threadId)}
                          >
                            <MessagesSquareIcon className="size-3.5 shrink-0" />
                            <span dir="auto" className="max-w-56 truncate">
                              {target.title || gt`Side chat`}
                            </span>
                          </Button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                )
              ) : null}
              {canReview ? (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={review}
                >
                  <MessageSquareQuoteIcon className="size-3.5" />
                  <T>Choose reviewer</T>
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
