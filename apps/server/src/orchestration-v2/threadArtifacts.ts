import type {
  MessageId,
  OrchestrationV2AppThread,
  OrchestrationV2Run,
  RunId,
  ThreadId,
  WorkingArtifact,
} from "@t3tools/contracts";
import {
  areSimilarArtifactTitles,
  artifactKey,
  extractArtifacts,
  matchesWorkingArtifact,
  normalizeArtifactId,
  normalizeArtifactTitleKey,
  resolveWorkingArtifact,
  withDraft,
  workingArtifactRef,
  type Artifact,
  type ArtifactDraft,
  type ArtifactMessage,
  type ArtifactVersion,
} from "@t3tools/shared/artifacts";
import * as Effect from "effect/Effect";

import type { ProjectionTimelinePage, ProjectionTimelinePageOptions } from "./ProjectionStore.ts";

const PAGE_LIMIT = 200;
const MAX_PAGES = 50;
export const WORKING_ARTIFACT_INLINE_MAX_CHARS = 32_000;
export const DEFAULT_ARTIFACT_READ_MAX_CHARS = 20_000;

export interface ThreadArtifactReader<E = unknown> {
  readonly getTimelinePage: (
    threadId: ThreadId,
    options: ProjectionTimelinePageOptions,
  ) => Effect.Effect<ProjectionTimelinePage, E>;
  readonly getThreadRecords: (
    threadId: ThreadId,
    fields: ReadonlyArray<"runs">,
    filter?: { readonly runIds?: ReadonlyArray<RunId> },
  ) => Effect.Effect<{ readonly runs: ReadonlyArray<OrchestrationV2Run> }, E>;
}

export interface ResolvedWorkingArtifactState {
  readonly ref: WorkingArtifact;
  readonly artifact: Artifact;
  readonly draft: ArtifactDraft;
  /** 1-based version number inside `artifact.versions`. */
  readonly version: number;
  readonly versionCount: number;
}

export interface ThreadArtifactsState {
  readonly artifacts: ReadonlyArray<Artifact>;
  readonly workingArtifact: WorkingArtifact | null;
  readonly working: ResolvedWorkingArtifactState | null;
}

function formatRunAuthor(run: OrchestrationV2Run | undefined): string | undefined {
  if (!run) return undefined;
  return `${run.providerInstanceId}/${run.modelSelection.model}`;
}

function safeFence(code: string, language: string): string {
  let width = 3;
  for (const run of code.matchAll(/`+/g)) {
    width = Math.max(width, run[0].length + 1);
  }
  const fence = "`".repeat(width);
  return `${fence}${language}\n${code}\n${fence}`;
}

function adjustStartBoundary(text: string, index: number): number {
  if (index <= 0) return 0;
  if (index >= text.length) return text.length;
  const code = text.charCodeAt(index);
  return code >= 0xdc00 && code <= 0xdfff ? index - 1 : index;
}

function adjustEndBoundary(text: string, start: number, end: number): number {
  if (end >= text.length) return text.length;
  if (end <= start) return start;
  const last = text.charCodeAt(end - 1);
  return last >= 0xd800 && last <= 0xdbff ? end - 1 : end;
}

export function sliceArtifactCode(
  code: string,
  offset = 0,
  maxChars = DEFAULT_ARTIFACT_READ_MAX_CHARS,
): {
  readonly code: string;
  readonly codeLength: number;
  readonly truncated: boolean;
  readonly nextOffset: number | null;
} {
  const start = adjustStartBoundary(code, Math.max(0, offset));
  const rawEnd = Math.min(code.length, start + Math.max(1, maxChars));
  const end = adjustEndBoundary(code, start, rawEnd);
  const truncated = end < code.length;
  return {
    code: code.slice(start, end),
    codeLength: code.length,
    truncated,
    nextOffset: truncated ? end : null,
  };
}

export function versionDigest(version: ArtifactVersion): string {
  return workingArtifactRef(version)?.digest ?? "";
}

export function versionIsWorking(
  version: ArtifactVersion,
  working: WorkingArtifact | null,
): boolean {
  return working !== null && matchesWorkingArtifact(version, working);
}

export const loadThreadArtifacts = Effect.fn("threadArtifacts.loadThreadArtifacts")(function* <E>(
  reader: ThreadArtifactReader<E>,
  thread: Pick<OrchestrationV2AppThread, "id" | "workingArtifact">,
) {
  const rows: Array<{
    readonly sourceThreadId: ThreadId;
    readonly messageId: MessageId;
    readonly text: string;
    readonly runId: RunId | null;
  }> = [];
  let afterPosition = -1;
  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex++) {
    const page = yield* reader.getTimelinePage(thread.id, {
      afterPosition,
      limit: PAGE_LIMIT,
      view: "messages",
    });
    for (const entry of page.items) {
      if (entry.item.type === "assistant_message" && !entry.item.streaming) {
        rows.push({
          sourceThreadId: entry.sourceThreadId,
          messageId: entry.item.messageId,
          text: entry.item.text,
          runId: entry.item.runId,
        });
      }
    }
    if (!page.hasMore || page.items.length === 0) break;
    const lastPosition = page.items.at(-1)?.position;
    if (lastPosition === undefined || lastPosition <= afterPosition) break;
    afterPosition = lastPosition;
  }

  const runIdsByThread = new Map<ThreadId, Set<RunId>>();
  for (const row of rows) {
    if (row.runId === null) continue;
    const set = runIdsByThread.get(row.sourceThreadId) ?? new Set<RunId>();
    set.add(row.runId);
    runIdsByThread.set(row.sourceThreadId, set);
  }

  const runsByKey = new Map<string, OrchestrationV2Run>();
  for (const [sourceThreadId, runIds] of runIdsByThread) {
    const { runs } = yield* reader.getThreadRecords(sourceThreadId, ["runs"], {
      runIds: [...runIds],
    });
    for (const run of runs) {
      runsByKey.set(`${sourceThreadId}:${run.id}`, run);
    }
  }

  const messages: ArtifactMessage[] = rows.map((row) => {
    const author =
      row.runId === null
        ? undefined
        : formatRunAuthor(runsByKey.get(`${row.sourceThreadId}:${row.runId}`));
    return {
      id: row.messageId,
      text: row.text,
      ...(author === undefined ? {} : { author }),
    };
  });

  const workingArtifact = thread.workingArtifact ?? null;
  const workingDraft = workingArtifact ? resolveWorkingArtifact(messages, workingArtifact) : null;
  const scanned = extractArtifacts(messages, workingDraft ?? undefined);
  if (!workingArtifact || !workingDraft) {
    return {
      artifacts: scanned,
      workingArtifact,
      working: null,
    } satisfies ThreadArtifactsState;
  }
  const { artifacts, artifact, version } = withDraft(scanned, workingDraft);
  return {
    artifacts,
    workingArtifact,
    working: {
      ref: workingArtifact,
      artifact,
      draft: workingDraft,
      version: version + 1,
      versionCount: artifact.versions.length,
    },
  } satisfies ThreadArtifactsState;
});

export function findThreadArtifact(
  artifacts: ReadonlyArray<Artifact>,
  query: { readonly key?: string | undefined; readonly title?: string | undefined },
): Artifact | null {
  if (query.key !== undefined) {
    const key = query.key.trim();
    const exact = artifacts.find((candidate) => candidate.key === key);
    if (exact) return exact;
    const lower = key.toLowerCase();
    const byLower = artifacts.find((candidate) => candidate.key.toLowerCase() === lower);
    if (byLower) return byLower;
    const normalizedId = normalizeArtifactId(key);
    if (normalizedId) {
      const byId = artifacts.find((candidate) => candidate.id === normalizedId);
      if (byId) return byId;
    }
    return null;
  }
  if (query.title !== undefined) {
    const title = query.title.trim();
    const lower = title.toLowerCase();
    const exact = artifacts.find((candidate) => candidate.title.toLowerCase() === lower);
    if (exact) return exact;
    const byNormalizedKey = artifacts.find(
      (candidate) => artifactKey({ kind: candidate.kind, title }) === candidate.key,
    );
    if (byNormalizedKey) return byNormalizedKey;
    const normalizedQuery = normalizeArtifactTitleKey(title);
    const bySimilar = artifacts.find((candidate) =>
      areSimilarArtifactTitles(normalizeArtifactTitleKey(candidate.title), normalizedQuery),
    );
    if (bySimilar) return bySimilar;
    const partial = artifacts.filter((candidate) => candidate.title.toLowerCase().includes(lower));
    if (partial.length === 1) return partial[0]!;
  }
  return null;
}

export function renderWorkingArtifactContext(
  threadId: ThreadId,
  working: ResolvedWorkingArtifactState,
  inlineMaxChars = WORKING_ARTIFACT_INLINE_MAX_CHARS,
): string {
  const { artifact, draft, ref, version, versionCount } = working;
  const lines = [
    "Pinned working artifact for this thread (the user marked this version as the active base):",
    `- Key: ${artifact.key}`,
    `- Title: ${draft.title}`,
    `- Kind: ${artifact.kind} (${draft.language})`,
    `- Version: v${version} of ${versionCount}`,
    ...(draft.author ? [`- Author: ${draft.author}`] : []),
    `- Source: messageId=${ref.messageId}, fence=${ref.fence === null ? "answer" : String(ref.fence)}, digest=${ref.digest.slice(0, 12)}`,
    `- Use t3_artifact_read({ threadId: "${threadId}", key: "${artifact.key}", version: <n> }) to read any version or t3_artifact_read({ threadId: "${threadId}", list: true }) to list artifacts.`,
  ];
  if (draft.code.length <= inlineMaxChars) {
    lines.push("", safeFence(draft.code, draft.language));
  } else {
    lines.push(
      `- Source omitted inline (${draft.code.length} chars). Read it in full with t3_artifact_read({ threadId: "${threadId}", working: true, offset: 0 }).`,
    );
  }
  return lines.join("\n");
}

export const formatWorkingArtifactContext = Effect.fn(
  "threadArtifacts.formatWorkingArtifactContext",
)(function* <E>(
  reader: ThreadArtifactReader<E>,
  thread: Pick<OrchestrationV2AppThread, "id" | "workingArtifact">,
) {
  if (!thread.workingArtifact) return "";
  const state = yield* loadThreadArtifacts(reader, thread);
  if (!state.working) return "";
  return renderWorkingArtifactContext(thread.id, state.working);
});
