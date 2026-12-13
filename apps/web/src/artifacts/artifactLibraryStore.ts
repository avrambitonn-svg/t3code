import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { artifactFromFence, artifactKey, type ArtifactDraft } from "@t3tools/shared/artifacts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "../lib/storage";

export interface LibraryArtifact extends ScopedThreadRef {
  readonly id: string;
  readonly draft: ArtifactDraft;
  readonly seenAt: number;
}

const LIBRARY_LIMIT = 150;
/** Larger artifacts stay in their thread: the library lives in local storage. */
const LIBRARY_CODE_LIMIT = 150_000;

function entry(ref: ScopedThreadRef, draft: ArtifactDraft, seenAt: number): LibraryArtifact {
  const { environmentId, threadId } = ref;
  return {
    id: `${scopedThreadKey(ref)}::${artifactKey(draft)}`,
    environmentId,
    threadId,
    draft,
    seenAt,
  };
}

// The original flat row's id was a library key, never a draft id. A fence id
// could survive in that key, or in the actual markup for older builds.
type LegacyEntry = Omit<LibraryArtifact, "draft"> & Omit<ArtifactDraft, "id">;
function isLegacyEntry(row: unknown): row is LegacyEntry {
  return (
    !!row &&
    typeof row === "object" &&
    "id" in row &&
    typeof row.id === "string" &&
    "environmentId" in row &&
    typeof row.environmentId === "string" &&
    "threadId" in row &&
    typeof row.threadId === "string" &&
    "kind" in row &&
    typeof row.kind === "string" &&
    "title" in row &&
    typeof row.title === "string" &&
    "language" in row &&
    typeof row.language === "string" &&
    "code" in row &&
    typeof row.code === "string" &&
    "seenAt" in row &&
    typeof row.seenAt === "number"
  );
}

function upgrade(row: LegacyEntry) {
  const { id, environmentId, threadId, seenAt, ...draft } = row;
  const prefix = `${scopedThreadKey(row)}::${row.kind}:`;
  const explicit = id.startsWith(prefix + "id:") && id !== prefix + row.title.toLowerCase();
  const artifactId = explicit
    ? id.slice(prefix.length + 3)
    : draft.origin?.fence === null
      ? undefined
      : artifactFromFence(draft.language, draft.code, draft.title)?.id;
  return entry(
    { environmentId, threadId },
    artifactId ? { ...draft, id: artifactId } : draft,
    seenAt,
  );
}

function sameSource(a: LibraryArtifact, b: LibraryArtifact) {
  const origin = a.draft.origin;
  return (
    !!origin &&
    a.threadId === b.threadId &&
    a.environmentId === b.environmentId &&
    a.draft.kind === b.draft.kind &&
    origin.messageId === b.draft.origin?.messageId &&
    origin.fence === b.draft.origin.fence
  );
}

export function migrateArtifactLibrary(value: unknown): Pick<ArtifactLibraryStore, "items"> {
  if (!value || typeof value !== "object" || !("items" in value) || !Array.isArray(value.items))
    return { items: [] };
  const items: LibraryArtifact[] = [];
  for (const row of value.items.filter(isLegacyEntry).sort((a, b) => b.seenAt - a.seenAt)) {
    const item = upgrade(row);
    if (!items.some((other) => other.id === item.id || sameSource(other, item))) items.push(item);
    if (items.length === LIBRARY_LIMIT) break;
  }
  return { items };
}

interface ArtifactLibraryStore {
  /** Every artifact a reply wrote on this machine, newest first. */
  readonly items: ReadonlyArray<LibraryArtifact>;
  readonly remember: (ref: ScopedThreadRef, draft: ArtifactDraft) => void;
  readonly forget: (id: string) => void;
}

export const useArtifactLibraryStore = create<ArtifactLibraryStore>()(
  persist(
    (set) => ({
      items: [],
      remember: (ref, draft) =>
        set((state) => {
          if (draft.code.length > LIBRARY_CODE_LIMIT) return state;
          const item = entry(ref, draft, Date.now());
          const known = state.items.find((candidate) => candidate.id === item.id)?.draft;
          // Also replace a legacy title key once a rendered fence supplies
          // identity metadata (e.g. an untitled flag) missing from storage.
          const matches = (candidate: LibraryArtifact) =>
            candidate.id === item.id || sameSource(item, candidate);
          if (
            known &&
            known.code === draft.code &&
            known.title === draft.title &&
            (known.origin || !draft.origin) &&
            !state.items.some(
              (candidate) => candidate.id !== item.id && sameSource(item, candidate),
            )
          )
            return state;
          return {
            items: [item, ...state.items.filter((candidate) => !matches(candidate))].slice(
              0,
              LIBRARY_LIMIT,
            ),
          };
        }),
      forget: (id) =>
        set((state) => ({ items: state.items.filter((candidate) => candidate.id !== id) })),
    }),
    {
      name: "t3code:artifact-library:v1",
      version: 1,
      partialize: ({ items }) => ({ items }),
      migrate: migrateArtifactLibrary,
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
    },
  ),
);
