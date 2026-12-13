import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { useEffect } from "react";
import {
  AppWindowIcon,
  ArrowUpRightIcon,
  AtomIcon,
  FileTextIcon,
  ImageIcon,
  TriangleAlertIcon,
  type LucideIcon,
} from "lucide-react";

import type { ArtifactDraft, ArtifactKind } from "../../artifacts/artifacts";
import { artifactKey } from "../../artifacts/artifacts";
import { useArtifactLibraryStore } from "../../artifacts/artifactLibraryStore";
import { artifactVersionErrorKey, useArtifactStore } from "../../artifacts/artifactStore";
import { useRightPanelStore } from "../../rightPanelStore";
import { Badge } from "../ui/badge";

export const ARTIFACT_KIND_ICON: Record<ArtifactKind, LucideIcon> = {
  html: AppWindowIcon,
  svg: ImageIcon,
  react: AtomIcon,
  markdown: FileTextIcon,
};

export function ArtifactKindLabel({ kind }: { readonly kind: ArtifactKind }) {
  if (kind === "markdown") return <T>Document</T>;
  return kind === "html" ? (
    <T context="kind of artifact">Web page</T>
  ) : kind === "svg" ? (
    <T context="kind of artifact">SVG image</T>
  ) : (
    <T context="kind of artifact">React component</T>
  );
}

/** Stands in the chat for an artifact a reply wrote; a click opens it beside the conversation. */
export function ArtifactCard({
  draft,
  threadRef,
}: {
  readonly draft: ArtifactDraft;
  readonly threadRef: ScopedThreadRef;
}) {
  const gt = useGT();
  const Icon = ARTIFACT_KIND_ICON[draft.kind];
  const lines = draft.code.split("\n").length;
  const title = draft.title;
  const threadKey = scopedThreadKey(threadRef);
  const versionErrorKey = artifactVersionErrorKey(threadKey, draft);
  const hasPreviewError = useArtifactStore((state) => Boolean(state.errors[versionErrorKey]));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the library in the sidebar lists every artifact a reply wrote, so each one is recorded when the chat shows it
  useEffect(() => {
    useArtifactLibraryStore.getState().remember({
      ...draft,
      id: `${threadKey}::${artifactKey(draft)}`,
      environmentId: threadRef.environmentId,
      threadId: threadRef.threadId,
    });
  }, [draft, threadKey, threadRef.environmentId, threadRef.threadId]);
  return (
    <button
      type="button"
      data-artifact-card
      data-artifact-kind={draft.kind}
      aria-label={gt`Open artifact: ${{ title }}`}
      onClick={() => {
        useArtifactStore.getState().select(scopedThreadKey(threadRef), draft);
        useRightPanelStore.getState().open(threadRef, "artifact");
      }}
      className="group/artifact my-2 flex w-full max-w-xl items-stretch overflow-hidden rounded-xl border border-border bg-card text-start outline-none transition-colors hover:border-ring/60 hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <span
        data-artifact-card-icon
        className="flex w-14 shrink-0 items-center justify-center border-e border-border bg-muted/50 text-muted-foreground group-hover/artifact:text-foreground"
      >
        <Icon className="size-5" strokeWidth={1.6} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col justify-center gap-0.5 px-3.5 py-2.5">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-sm font-medium text-foreground">{draft.title}</span>
          {hasPreviewError ? (
            <Badge variant="error" size="sm" data-artifact-error-badge>
              <TriangleAlertIcon />
              <T context="badge when an artifact preview throws a JavaScript error">Error</T>
            </Badge>
          ) : null}
        </span>
        <span className="truncate text-xs text-muted-foreground">
          <ArtifactKindLabel kind={draft.kind} />
          {" · "}
          <T>
            <Var>{lines}</Var> lines
          </T>
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1 pe-3.5 text-xs text-muted-foreground group-hover/artifact:text-foreground">
        <T context="open an artifact beside the chat">Open</T>
        <ArrowUpRightIcon className="size-3.5 rtl:-scale-x-100" />
      </span>
    </button>
  );
}
