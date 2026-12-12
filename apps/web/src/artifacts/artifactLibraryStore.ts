import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "../lib/storage";

import type { ArtifactDraft } from "./artifacts";

export interface LibraryArtifact extends ArtifactDraft {
  readonly id: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly seenAt: number;
}

const LIBRARY_LIMIT = 150;
/** Larger artifacts stay in their thread: the library lives in local storage. */
const LIBRARY_CODE_LIMIT = 150_000;

interface ArtifactLibraryStore {
  /** Every artifact a reply wrote on this machine, newest first. */
  readonly items: ReadonlyArray<LibraryArtifact>;
  readonly remember: (item: Omit<LibraryArtifact, "seenAt">) => void;
  readonly forget: (id: string) => void;
}

export const useArtifactLibraryStore = create<ArtifactLibraryStore>()(
  persist(
    (set) => ({
      items: [],
      remember: (item) =>
        set((state) => {
          if (item.code.length > LIBRARY_CODE_LIMIT) return state;
          const known = state.items.find((candidate) => candidate.id === item.id);
          // Upgrade library entries saved before the message and fence were recorded.
          if (known && known.code === item.code && (known.origin || !item.origin)) return state;
          return {
            items: [
              { ...item, seenAt: Date.now() },
              ...state.items.filter((candidate) => candidate.id !== item.id),
            ].slice(0, LIBRARY_LIMIT),
          };
        }),
      forget: (id) =>
        set((state) => ({ items: state.items.filter((candidate) => candidate.id !== id) })),
    }),
    {
      name: "t3code:artifact-library:v1",
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
    },
  ),
);
