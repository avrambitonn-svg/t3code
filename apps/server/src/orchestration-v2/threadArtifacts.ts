import type {
  MessageId,
  OrchestrationV2AppThread,
  OrchestrationV2ConversationMessage,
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
  UNTITLED_ARTIFACT_KEY_SEGMENT,
  withDraft,
  workingArtifactRef,
  type Artifact,
  type ArtifactDraft,
  type ArtifactMessage,
  type ArtifactVersion,
} from "@t3tools/shared/artifacts";
import * as Effect from "effect/Effect";

import type { ProjectionTimelinePage, ProjectionTimelinePageOptions } from "./ProjectionStore.ts";

const PAGE_LIMIT = 500;
const DEFAULT_MAX_PAGES = 10_000;
export const WORKING_ARTIFACT_INLINE_MAX_CHARS = 32_000;
export const DEFAULT_ARTIFACT_READ_MAX_CHARS = 20_000;

export interface ThreadArtifactReader<E = unknown> extends Partial<WorkingArtifactDirectReader<E>> {
  readonly getTimelinePage: (
    threadId: ThreadId,
    options: ProjectionTimelinePageOptions,
  ) => Effect.Effect<ProjectionTimelinePage, E>;
  readonly getThreadRecords: (
    threadId: ThreadId,
    fields: ReadonlyArray<"messages" | "runs">,
    filter?: {
      readonly messageIds?: ReadonlyArray<MessageId>;
      readonly runIds?: ReadonlyArray<RunId>;
    },
  ) => Effect.Effect<WorkingArtifactThreadRecords, E>;
}

type WorkingArtifactMessageRecord = Pick<
  OrchestrationV2ConversationMessage,
  "id" | "role" | "text" | "runId"
>;

interface WorkingArtifactThreadRecords {
  readonly thread: Pick<OrchestrationV2AppThread, "id" | "forkedFrom">;
  readonly messages?: ReadonlyArray<WorkingArtifactMessageRecord>;
  readonly runs?: ReadonlyArray<OrchestrationV2Run>;
}

export interface WorkingArtifactDirectReader<E = unknown> {
  readonly getThreadRecords: (
    threadId: ThreadId,
    fields: ReadonlyArray<"messages" | "runs">,
    filter?: {
      readonly messageIds?: ReadonlyArray<MessageId>;
      readonly runIds?: ReadonlyArray<RunId>;
    },
  ) => Effect.Effect<WorkingArtifactThreadRecords, E>;
}

export interface DirectWorkingArtifact {
  readonly ref: WorkingArtifact;
  readonly key: string;
  readonly draft: ArtifactDraft;
}

export interface ResolvedWorkingArtifactState {
  readonly ref: WorkingArtifact;
  readonly key: string;
  /** Matching artifact bucket from scanned history, or null if resolved directly past a scan cap. */
  readonly artifact: Artifact | null;
  readonly draft: ArtifactDraft;
  /** 1-based version number inside `artifact.versions`, or null when scan truncation prevents exact numbering. */
  readonly version: number | null;
  /** Total versions in `artifact.versions`, or null when scan truncation omitted later history. */
  readonly versionCount: number | null;
}

export interface ThreadArtifactsState {
  readonly messages: ReadonlyArray<ArtifactMessage>;
  readonly artifacts: ReadonlyArray<Artifact>;
  readonly workingArtifact: WorkingArtifact | null;
  readonly working: ResolvedWorkingArtifactState | null;
  readonly truncated: boolean;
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
  if (last >= 0xd800 && last <= 0xdbff) {
    // Include the trailing low surrogate when backing up would stall at `start`.
    return end - 1 > start ? end - 1 : Math.min(text.length, end + 1);
  }
  return end;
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
  thread: Pick<OrchestrationV2AppThread, "id" | "workingArtifact" | "forkedFrom">,
  options?: { readonly maxPages?: number },
) {
  const maxPages = Math.max(1, options?.maxPages ?? DEFAULT_MAX_PAGES);
  const rows: Array<{
    readonly sourceThreadId: ThreadId;
    readonly messageId: MessageId;
    readonly text: string;
    readonly runId: RunId | null;
  }> = [];
  let afterPosition = -1;
  let truncated = false;
  for (let pageIndex = 0; pageIndex < maxPages; pageIndex++) {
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
    if (pageIndex === maxPages - 1) {
      truncated = true;
    }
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
    for (const run of runs ?? []) {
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
  const resolvedInScan = workingArtifact ? resolveWorkingArtifact(messages, workingArtifact) : null;
  let workingDraft = resolvedInScan;
  // If the thread exceeded maxPages, look up the pinned message directly without splicing it into
  // a truncated version list with a fabricated version number.
  if (workingArtifact && !workingDraft && typeof reader.getThreadRecords === "function") {
    const direct = yield* loadWorkingArtifactDirect(reader, thread);
    if (direct) workingDraft = direct.draft;
  }
  const scanned = extractArtifacts(
    messages,
    resolvedInScan ?? (truncated ? undefined : (workingDraft ?? undefined)),
  );
  if (!workingArtifact || !workingDraft) {
    return {
      messages,
      artifacts: scanned,
      workingArtifact,
      working: null,
      truncated,
    } satisfies ThreadArtifactsState;
  }
  if (truncated && !resolvedInScan) {
    return {
      messages,
      artifacts: scanned,
      workingArtifact,
      working: {
        ref: workingArtifact,
        key: artifactKey(workingDraft),
        artifact: null,
        draft: workingDraft,
        version: null,
        versionCount: null,
      },
      truncated,
    } satisfies ThreadArtifactsState;
  }
  const { artifacts, artifact, version } = withDraft(scanned, workingDraft);
  return {
    messages,
    artifacts,
    workingArtifact,
    working: {
      ref: workingArtifact,
      key: artifact.key,
      artifact,
      draft: workingDraft,
      version: version + 1,
      versionCount: truncated ? null : artifact.versions.length,
    },
    truncated,
  } satisfies ThreadArtifactsState;
});

export type ThreadArtifactMatch =
  | { readonly status: "found"; readonly artifact: Artifact }
  | { readonly status: "ambiguous"; readonly candidates: ReadonlyArray<Artifact> }
  | { readonly status: "not_found" };

function pickUnique(candidates: ReadonlyArray<Artifact>): ThreadArtifactMatch | null {
  if (candidates.length === 1) return { status: "found", artifact: candidates[0]! };
  if (candidates.length > 1) return { status: "ambiguous", candidates };
  return null;
}

export function findThreadArtifact(
  artifacts: ReadonlyArray<Artifact>,
  query: { readonly key?: string | undefined; readonly title?: string | undefined },
): ThreadArtifactMatch {
  if (query.key !== undefined) {
    const key = query.key.trim();
    const exact = pickUnique(artifacts.filter((candidate) => candidate.key === key));
    if (exact) return exact;
    const lower = key.toLowerCase();
    const byLower = pickUnique(
      artifacts.filter((candidate) => candidate.key.toLowerCase() === lower),
    );
    if (byLower) return byLower;
    const explicitIdKey = /^(html|svg|react|markdown):id:(.+)$/i.exec(key);
    if (explicitIdKey) {
      const wantedKind = explicitIdKey[1]!.toLowerCase();
      const wantedId = normalizeArtifactId(explicitIdKey[2]!);
      if (wantedId) {
        const byExplicitKey = pickUnique(
          artifacts.filter(
            (candidate) => candidate.kind === wantedKind && candidate.id === wantedId,
          ),
        );
        if (byExplicitKey) return byExplicitKey;
      }
    }
    // Direct working-artifact lookup computes `<kind>:<slug>` from the pinned version's own title,
    // which may differ slightly from the earlier version's canonical bucket key.
    const typedTitleKey = /^(html|svg|react|markdown):(.+)$/i.exec(key);
    const typedTitleRemainder = typedTitleKey?.[2]?.toLowerCase();
    if (
      typedTitleKey &&
      typedTitleRemainder !== undefined &&
      !typedTitleRemainder.startsWith("id:") &&
      typedTitleRemainder !== UNTITLED_ARTIFACT_KEY_SEGMENT
    ) {
      const wantedKind = typedTitleKey[1]!.toLowerCase();
      const wantedSlug = normalizeArtifactTitleKey(typedTitleKey[2]!);
      const bySimilarKey = pickUnique(
        artifacts.filter((candidate) => {
          if (
            candidate.kind !== wantedKind ||
            candidate.key.startsWith("answer:") ||
            candidate.untitled
          ) {
            return false;
          }
          if (areSimilarArtifactTitles(normalizeArtifactTitleKey(candidate.title), wantedSlug)) {
            return true;
          }
          const keyPrefix = `${wantedKind}:`;
          if (candidate.key.startsWith(keyPrefix) && !candidate.key.startsWith(`${keyPrefix}id:`)) {
            return areSimilarArtifactTitles(
              normalizeArtifactTitleKey(candidate.key.slice(keyPrefix.length)),
              wantedSlug,
            );
          }
          return false;
        }),
      );
      if (bySimilarKey) return bySimilarKey;
    }
    const normalizedId = normalizeArtifactId(key);
    if (normalizedId) {
      const byId = pickUnique(artifacts.filter((candidate) => candidate.id === normalizedId));
      if (byId) return byId;
    }
    return { status: "not_found" };
  }
  if (query.title !== undefined) {
    const title = query.title.trim();
    const lower = title.toLowerCase();
    const exact = pickUnique(
      artifacts.filter((candidate) => candidate.title.toLowerCase() === lower),
    );
    if (exact) return exact;
    const normalizedQuery = normalizeArtifactTitleKey(title);
    const byNormalized = pickUnique(
      artifacts.filter(
        (candidate) =>
          artifactKey({ kind: candidate.kind, title }) === candidate.key ||
          normalizeArtifactTitleKey(candidate.title) === normalizedQuery,
      ),
    );
    if (byNormalized) return byNormalized;
    const bySimilar = pickUnique(
      artifacts.filter(
        (candidate) =>
          !candidate.untitled &&
          areSimilarArtifactTitles(normalizeArtifactTitleKey(candidate.title), normalizedQuery),
      ),
    );
    if (bySimilar) return bySimilar;
    const partial = pickUnique(
      artifacts.filter((candidate) => candidate.title.toLowerCase().includes(lower)),
    );
    if (partial) return partial;
  }
  return { status: "not_found" };
}

export function workingArtifactDeliveryKey(ref: WorkingArtifact): string {
  return `${ref.messageId}:${ref.fence === null ? "answer" : String(ref.fence)}:${ref.digest}`;
}

const MAX_FORK_ANCESTOR_HOPS = 16;

/** Resolves the pinned working artifact by reading only its referenced message (no history scan). */
export const loadWorkingArtifactDirect = Effect.fn("threadArtifacts.loadWorkingArtifactDirect")(
  function* <E>(
    reader: WorkingArtifactDirectReader<E>,
    thread: Pick<OrchestrationV2AppThread, "id" | "workingArtifact" | "forkedFrom">,
  ) {
    const ref = thread.workingArtifact ?? null;
    if (!ref) return null;
    const seen = new Set<ThreadId>();
    let currentThreadId: ThreadId | null = thread.id;
    for (let hop = 0; hop < MAX_FORK_ANCESTOR_HOPS && currentThreadId !== null; hop++) {
      if (seen.has(currentThreadId)) break;
      seen.add(currentThreadId);
      const records: WorkingArtifactThreadRecords = yield* reader.getThreadRecords(
        currentThreadId,
        ["messages"],
        { messageIds: [ref.messageId] },
      );
      const message = records.messages?.find(
        (candidate) => candidate.id === ref.messageId && candidate.role === "assistant",
      );
      if (message) {
        let author: string | undefined;
        if (message.runId !== null) {
          const runRecords = yield* reader.getThreadRecords(currentThreadId, ["runs"], {
            runIds: [message.runId],
          });
          author = formatRunAuthor(
            runRecords.runs?.find((candidate) => candidate.id === message.runId),
          );
        }
        const draft = resolveWorkingArtifact(
          [{ id: message.id, text: message.text, ...(author === undefined ? {} : { author }) }],
          ref,
        );
        if (!draft) return null;
        return {
          ref,
          key: artifactKey(draft),
          draft,
        } satisfies DirectWorkingArtifact;
      }
      currentThreadId =
        records.thread.forkedFrom?.type === "run" ? records.thread.forkedFrom.threadId : null;
    }
    return null;
  },
);

export function renderWorkingArtifactContext(
  threadId: ThreadId,
  working: DirectWorkingArtifact,
  options?: {
    readonly includeCode?: boolean;
    readonly inlineMaxChars?: number;
  },
): string {
  const { key, draft, ref } = working;
  const includeCode = options?.includeCode ?? true;
  const inlineMaxChars = options?.inlineMaxChars ?? WORKING_ARTIFACT_INLINE_MAX_CHARS;
  if (!includeCode) {
    return `Pinned working artifact unchanged: "${draft.title}" (${key}, digest=${ref.digest.slice(0, 12)}). Use t3_artifact_read({ threadId: "${threadId}", working: true }) if you need its source again.`;
  }
  const lines = [
    "Pinned working artifact for this thread (the user marked this version as the active base):",
    `- Key: ${key}`,
    `- Title: ${draft.title}`,
    `- Kind: ${draft.kind} (${draft.language})`,
    ...(draft.author ? [`- Author: ${draft.author}`] : []),
    `- Source: messageId=${ref.messageId}, fence=${ref.fence === null ? "answer" : String(ref.fence)}, digest=${ref.digest.slice(0, 12)}`,
    `- Use t3_artifact_read({ threadId: "${threadId}", working: true }) to re-read it, t3_artifact_read({ threadId: "${threadId}", key: "${key}", version: <n> }) for another version, or t3_artifact_read({ threadId: "${threadId}", list: true }) to list artifacts.`,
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
  reader: WorkingArtifactDirectReader<E>,
  thread: Pick<OrchestrationV2AppThread, "id" | "workingArtifact" | "forkedFrom">,
  options?: { readonly includeCode?: boolean },
) {
  if (!thread.workingArtifact) return "";
  const direct = yield* loadWorkingArtifactDirect(reader, thread);
  if (!direct) return "";
  return renderWorkingArtifactContext(thread.id, direct, options);
});
