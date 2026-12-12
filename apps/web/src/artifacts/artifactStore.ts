import type { AssistantCitation } from "@t3tools/contracts";
import { create } from "zustand";

import type { ArtifactDraft } from "./artifacts";

/** A null selection follows the thread's saved version. Browsing never changes it. */
type ArtifactSelection =
  | ArtifactDraft
  | { readonly citation: AssistantCitation; readonly key: string }
  | null;

interface ArtifactStore {
  /** The artifact shown in each thread's panel, by thread key. Held in memory. */
  readonly selected: Readonly<Record<string, ArtifactSelection>>;
  readonly select: (threadKey: string, draft: ArtifactSelection) => void;
}

export const useArtifactStore = create<ArtifactStore>()((set) => ({
  selected: {},
  select: (threadKey, draft) =>
    set((state) => ({ selected: { ...state.selected, [threadKey]: draft } })),
}));
