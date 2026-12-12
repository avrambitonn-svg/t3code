import { create } from "zustand";

import type { ArtifactDraft } from "./artifacts";

interface ArtifactStore {
  /** The artifact shown in each thread's panel, by thread key. Held in memory. */
  readonly selected: Readonly<Record<string, ArtifactDraft>>;
  readonly select: (threadKey: string, draft: ArtifactDraft) => void;
}

export const useArtifactStore = create<ArtifactStore>()((set) => ({
  selected: {},
  select: (threadKey, draft) =>
    set((state) => ({ selected: { ...state.selected, [threadKey]: draft } })),
}));
