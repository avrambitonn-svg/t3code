import { useAtomValue } from "@effect/atom-react";
import {
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  MessageId,
  type AssistantCitation,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ChevronDownIcon,
  MessageSquareQuoteIcon,
  MessagesSquareIcon,
  QuoteIcon,
  Volume2Icon,
} from "lucide-react";
import { use, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { resolveShortcutCommand, type ShortcutMatchContext } from "~/keybindings";
import {
  captureAssistantTextSelection,
  type AssistantCitationSourceAnchor,
} from "~/lib/assistantTextSelection";
import { isEditableFocused } from "~/lib/editableFocus";
import {
  isSelectionRectVisible,
  observeSelectionActions,
  resolveSelectionToolbarMaxWidth,
  resolveSelectionToolbarPosition,
} from "~/lib/selectionActions";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { Button } from "../ui/button";
import { usePortalContainer } from "../ui/portal-container";
import { BackgroundThreadContext, HiddenThreadContext } from "./backgroundThread";
import { handleSideChatMenuKeyDown, type OpenSideChatTarget } from "./openSideChats";

export function AssistantSelectionToolbar({
  viewport,
  threadRef,
  onCite,
  getShortcutContext,
  onAskInSideChat,
  openSideChats,
  onQuoteToSideChat,
  readFromHere,
}: {
  viewport: HTMLElement | null;
  threadRef: ScopedThreadRef;
  onCite?: (citation: AssistantCitation, sourceAnchor: AssistantCitationSourceAnchor) => boolean;
  getShortcutContext?: ((target?: EventTarget | null) => ShortcutMatchContext) | undefined;
  /** Starts a side chat whose unsent draft cites the selection; false keeps the selection. */
  onAskInSideChat?: (citation: AssistantCitation) => boolean;
  /** Open side chats of this thread that can receive a quoted passage without restarting. */
  openSideChats?: ReadonlyArray<OpenSideChatTarget>;
  onQuoteToSideChat?: (citation: AssistantCitation, targetThreadId: ThreadId) => boolean;
  /** Reads a reply aloud from the start of the selection. */
  readFromHere?: {
    readonly canRead: (messageId: MessageId) => boolean;
    readonly read: (messageId: MessageId, node: Node, offset: number) => void;
  };
}) {
  const [selection, setSelection] = useState<{
    citation: AssistantCitation;
    placement: Pick<
      Parameters<typeof resolveSelectionToolbarPosition>[0],
      "bounds" | "selection" | "anchorLeft"
    >;
    sourceAnchor: AssistantCitationSourceAnchor;
  } | null>(null);
  const [sideChatChooserOpen, setSideChatChooserOpen] = useState(false);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const citeButtonRef = useRef<HTMLButtonElement>(null);
  const sideChatTriggerRef = useRef<HTMLButtonElement>(null);
  const sideChatMenuRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<ReturnType<typeof observeSelectionActions> | null>(null);
  const backgroundThread = use(BackgroundThreadContext);
  const hiddenThread = use(HiddenThreadContext);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const gt = useGT();
  const view = useOwnerWindow();
  const portalContainer = usePortalContainer();
  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const toolbar = toolbarRef.current;
    if (!toolbar || event.isComposing || event.defaultPrevented) return;
    const citeButton = citeButtonRef.current;
    if (citeButton && !citeButton.disabled) {
      const context = getShortcutContext?.(event.target) ?? {
        editableFocus: isEditableFocused(event.target),
      };
      if (
        resolveShortcutCommand(event, keybindings, { context }) === "chat.citeSelection" &&
        // Screen readers can select reply text while focus stays in the composer.
        (!context.editableFocus ||
          (viewport !== null && captureAssistantTextSelection(viewport, view.getSelection())))
      ) {
        event.preventDefault();
        event.stopPropagation();
        citeButton.click();
        return;
      }
    }
    if (
      backgroundThread ||
      toolbar.contains(event.target as Node) ||
      event.key !== "Tab" ||
      event.shiftKey ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    ) {
      return;
    }
    const action = toolbar.querySelector<HTMLButtonElement>("button:enabled");
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    action.focus({ preventScroll: true });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the toolbar DOM node and places it beside the selection before paint; its size follows the actions shown
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar || !selection) return;
    const viewport = { width: view.innerWidth, height: view.innerHeight };
    // Set before measuring: a narrow timeline wraps the actions, which changes the height, and
    // an earlier position near the right edge would wrap them sooner.
    toolbar.style.left = "0px";
    toolbar.style.maxWidth = `${resolveSelectionToolbarMaxWidth({ bounds: selection.placement.bounds, viewport })}px`;
    const position = resolveSelectionToolbarPosition({
      ...selection.placement,
      size: { width: toolbar.offsetWidth, height: toolbar.offsetHeight },
      viewport,
    });
    toolbar.style.left = `${position.x}px`;
    toolbar.style.top = `${position.y}px`;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to document selectionchange and keydown to track text selections in the viewport
  useEffect(() => {
    if (!viewport) return;
    const clear = () => {
      setSideChatChooserOpen(false);
      setSelection(null);
    };
    const update = () => {
      const nativeSelection = view.getSelection();
      const captured = captureAssistantTextSelection(viewport, nativeSelection);
      const messageId = captured?.source.dataset.assistantCitationSource;
      if (!captured || !messageId) {
        clear();
        return;
      }
      const rect = captured.range.getBoundingClientRect();
      const viewportRect = viewport.getBoundingClientRect();
      if (!isSelectionRectVisible(rect, [viewportRect])) {
        clear();
        return;
      }
      // A selection can cross blocks with different clipping ancestors.
      const common = captured.range.commonAncestorContainer;
      const walker = view.document.createTreeWalker(common, NodeFilter.SHOW_TEXT);
      let node = common.nodeType === Node.TEXT_NODE ? common : walker.nextNode();
      let visible = false;
      for (; node && !visible; node = walker.nextNode()) {
        if (!captured.range.intersectsNode(node)) continue;
        if (node.parentElement && getComputedStyle(node.parentElement).userSelect === "none")
          continue;
        const fragment = view.document.createRange();
        fragment.selectNodeContents(node);
        if (node === captured.range.startContainer) {
          fragment.setStart(node, captured.range.startOffset);
        }
        if (node === captured.range.endContainer) {
          fragment.setEnd(node, captured.range.endOffset);
        }
        if (!fragment.toString().trim()) continue;
        const lines = Array.from(fragment.getClientRects());
        if (!lines.some((line) => isSelectionRectVisible(line, [viewportRect]))) continue;
        const clips: Pick<DOMRect, "left" | "right" | "top" | "bottom">[] = [viewportRect];
        for (
          let element = node.parentElement;
          element && element !== viewport;
          element = element.parentElement
        ) {
          const style = getComputedStyle(element);
          const clipX = style.overflowX !== "visible";
          const clipY = style.overflowY !== "visible";
          if (!clipX && !clipY) continue;
          const bounds = element.getBoundingClientRect();
          const left = bounds.left + element.clientLeft;
          const top = bounds.top + element.clientTop;
          clips.push({
            left: clipX ? left : -Infinity,
            right: clipX ? left + element.clientWidth : Infinity,
            top: clipY ? top : -Infinity,
            bottom: clipY ? top + element.clientHeight : Infinity,
          });
        }
        visible = lines.some((line) => isSelectionRectVisible(line, clips));
      }
      if (!visible) {
        clear();
        return;
      }
      setSideChatChooserOpen(false);
      setSelection({
        sourceAnchor: { source: captured.source, range: captured.range, viewport },
        citation: {
          version: 1,
          ...threadRef,
          messageId: MessageId.make(messageId),
          ...captured.selector,
        },
        placement: {
          bounds: viewportRect,
          selection: rect,
          // The message's own edge, so every selection in it shows the actions in one column.
          anchorLeft: captured.source.getBoundingClientRect().left,
        },
      });
    };
    const actions = observeSelectionActions({
      element: viewport,
      getActionElement: () => toolbarRef.current,
      restoreAfterScroll: true,
      immediateMultiClick: true,
      onSelection: update,
      onDismiss: clear,
    });
    actionsRef.current = actions;
    // Cite belongs to whichever visible timeline owns the selection; Tab stays foreground-only.
    if (!hiddenThread) view.document.addEventListener("keydown", handleKeyDown, true);
    view.document.addEventListener("selectionchange", actions.selectionChanged);
    return () => {
      view.document.removeEventListener("keydown", handleKeyDown, true);
      view.document.removeEventListener("selectionchange", actions.selectionChanged);
      actions.dispose();
      actionsRef.current = null;
    };
  }, [hiddenThread, threadRef, view, viewport]);

  if (!selection) return null;
  const tooLong = selection.citation.text.length > ASSISTANT_CITATION_MAX_TEXT_LENGTH;
  const dismiss = () => {
    actionsRef.current?.cancel();
    setSideChatChooserOpen(false);
    setSelection(null);
  };
  const cite = () => {
    if (tooLong || !onCite?.(selection.citation, selection.sourceAnchor)) return false;
    view.getSelection()?.removeAllRanges();
    dismiss();
    return true;
  };
  const askInSideChat = () => {
    if (tooLong || !onAskInSideChat?.(selection.citation)) return;
    view.getSelection()?.removeAllRanges();
    dismiss();
  };
  const availableSideChats = openSideChats ?? [];
  const canQuoteToSideChat = Boolean(onQuoteToSideChat && availableSideChats.length > 0);
  const quoteToSideChat = (targetThreadId: ThreadId) => {
    if (tooLong || !onQuoteToSideChat?.(selection.citation, targetThreadId)) return;
    view.getSelection()?.removeAllRanges();
    dismiss();
  };
  const { messageId } = selection.citation;
  const readable = readFromHere?.canRead(messageId) === true;
  const read = () => {
    const { range } = selection.sourceAnchor;
    readFromHere?.read(messageId, range.startContainer, range.startOffset);
    view.getSelection()?.removeAllRanges();
    dismiss();
  };
  if (!onCite && !onAskInSideChat && !canQuoteToSideChat && !readable) return null;
  return createPortal(
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label={gt`Selection actions`}
      className="fixed z-50 flex flex-col gap-1 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg"
      onPointerDown={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          if (sideChatChooserOpen) {
            setSideChatChooserOpen(false);
          } else {
            dismiss();
          }
        }
      }}
    >
      <div className="flex flex-wrap gap-0.5">
        {onCite ? (
          <Button
            ref={citeButtonRef}
            type="button"
            size="sm"
            variant="ghost"
            disabled={tooLong}
            data-assistant-cite-action={hiddenThread ? undefined : tooLong ? "disabled" : "enabled"}
            aria-label={
              tooLong ? gt`Selection is too long to cite` : gt`Cite selection in composer`
            }
            onClick={cite}
          >
            <QuoteIcon aria-hidden="true" />
            {tooLong
              ? gt`Shorten selection`
              : gt({ context: "verb, button that quotes the selected text" })`Cite`}
          </Button>
        ) : null}
        {canQuoteToSideChat ? (
          <Button
            ref={sideChatTriggerRef}
            type="button"
            size="sm"
            variant="ghost"
            disabled={tooLong}
            data-quote-to-side-chat-action
            aria-expanded={availableSideChats.length > 1 ? sideChatChooserOpen : undefined}
            aria-haspopup={availableSideChats.length > 1 ? "menu" : undefined}
            onKeyDown={(event) => {
              if (availableSideChats.length > 1 && event.key === "ArrowDown") {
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
              if (availableSideChats.length === 1) {
                quoteToSideChat(availableSideChats[0]!.threadId);
              } else {
                const nextOpen = !sideChatChooserOpen;
                setSideChatChooserOpen(nextOpen);
                if (nextOpen) {
                  requestAnimationFrame(() => {
                    sideChatMenuRef.current
                      ?.querySelector<HTMLButtonElement>('[role="menuitem"]:enabled')
                      ?.focus({ preventScroll: true });
                  });
                }
              }
            }}
          >
            <MessageSquareQuoteIcon aria-hidden="true" />
            {gt`Quote to side chat`}
            {availableSideChats.length > 1 ? (
              <ChevronDownIcon aria-hidden="true" className="size-3.5" />
            ) : null}
          </Button>
        ) : null}
        {onAskInSideChat ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={tooLong}
            onClick={askInSideChat}
          >
            <MessagesSquareIcon aria-hidden="true" />
            {gt`Ask in side chat`}
          </Button>
        ) : null}
        {readable ? (
          <Button type="button" size="sm" variant="ghost" onClick={read}>
            <Volume2Icon aria-hidden="true" />
            {gt`Read from here`}
          </Button>
        ) : null}
      </div>
      {canQuoteToSideChat && sideChatChooserOpen && availableSideChats.length > 1 ? (
        <div
          ref={sideChatMenuRef}
          role="menu"
          aria-label={gt`Choose side chat`}
          onKeyDown={(event) =>
            handleSideChatMenuKeyDown(event, {
              onClose: () => setSideChatChooserOpen(false),
              returnFocusTo: sideChatTriggerRef.current,
            })
          }
          className="flex flex-col gap-0.5 border-t border-border pt-1"
        >
          {availableSideChats.map((target) => (
            <Button
              key={target.threadId}
              type="button"
              role="menuitem"
              size="sm"
              variant="ghost"
              data-quote-side-chat-option={target.threadId}
              className="justify-start text-start"
              onClick={() => quoteToSideChat(target.threadId)}
            >
              <MessagesSquareIcon aria-hidden="true" className="size-3.5 shrink-0" />
              <span dir="auto" className="max-w-56 truncate">
                {target.title || gt`Side chat`}
              </span>
            </Button>
          ))}
        </div>
      ) : null}
    </div>,
    portalContainer ?? document.body,
  );
}
