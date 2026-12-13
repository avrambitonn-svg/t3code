import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import type { AssistantCitation } from "@t3tools/contracts";
import { create } from "zustand";

import { artifactKey, workingArtifactRef, type ArtifactDraft } from "./artifacts";

/** A null selection follows the thread's saved version. Browsing never changes it. */
type ArtifactSelection =
  | ArtifactDraft
  | { readonly citation: AssistantCitation; readonly key: string }
  | null;

export function artifactVersionErrorKey(
  threadKey: string,
  draft: Pick<ArtifactDraft, "kind" | "title" | "origin" | "code" | "language">,
): string {
  const ref = workingArtifactRef(draft);
  if (ref) {
    return `${threadKey}::${ref.messageId}:${ref.fence ?? "answer"}:${ref.digest}`;
  }
  return `${threadKey}::${artifactKey(draft)}:${bytesToHex(sha256(utf8ToBytes(draft.code)))}`;
}

interface ArtifactStore {
  /** The artifact shown in each thread's panel, by thread key. Held in memory. */
  readonly selected: Readonly<Record<string, ArtifactSelection>>;
  readonly select: (threadKey: string, draft: ArtifactSelection) => void;
  /** Runtime or build JS errors reported by the preview iframe, keyed by artifact version. */
  readonly errors: Readonly<Record<string, string>>;
  readonly setError: (versionKey: string, error: string | null) => void;
}

export const useArtifactStore = create<ArtifactStore>()((set) => ({
  selected: {},
  select: (threadKey, draft) =>
    set((state) => ({ selected: { ...state.selected, [threadKey]: draft } })),
  errors: {},
  setError: (versionKey, error) =>
    set((state) => {
      if (error === null) {
        if (!(versionKey in state.errors)) return state;
        const { [versionKey]: _removed, ...rest } = state.errors;
        return { errors: rest };
      }
      if (state.errors[versionKey] === error) return state;
      return { errors: { ...state.errors, [versionKey]: error } };
    }),
}));
