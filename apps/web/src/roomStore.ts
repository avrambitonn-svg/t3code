import type {
  EnvironmentId,
  MessageId,
  ModelSelection,
  ProviderInteractionMode,
  RuntimeMode,
  ThreadId,
} from "@t3tools/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "./lib/storage";

/** Rounds a debate may run; null keeps it going until the user returns. */
export const ROOM_ROUND_LIMITS = [3, 5, 10, null] as const;
export type RoomRoundLimit = (typeof ROOM_ROUND_LIMITS)[number];

export interface RoomSpeaker {
  readonly selection: ModelSelection;
  readonly label: string;
}

/** A debate in progress in one thread. It lives in memory: a reload ends it. */
export interface RoomDebate {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly speakers: ReadonlyArray<RoomSpeaker>;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly roundLimit: RoomRoundLimit;
  /** The round being spoken now; the user's message opens round 1. */
  readonly round: number;
  /** The user message that opened the room turn; the debate is every run from it on. */
  readonly openingMessageId: MessageId;
}

interface RoomStore {
  /** Whether a room keeps debating after every model answered once. */
  readonly debateEnabled: boolean;
  readonly roundLimit: RoomRoundLimit;
  readonly debates: Readonly<Record<string, RoomDebate>>;
  readonly setDebateEnabled: (enabled: boolean) => void;
  readonly setRoundLimit: (limit: RoomRoundLimit) => void;
  readonly startDebate: (threadKey: string, debate: RoomDebate) => void;
  readonly updateDebate: (threadKey: string, update: (debate: RoomDebate) => RoomDebate) => void;
  readonly endDebate: (threadKey: string) => void;
}

export const useRoomStore = create<RoomStore>()(
  persist(
    (set) => ({
      debateEnabled: false,
      roundLimit: 10,
      debates: {},
      setDebateEnabled: (debateEnabled) => set({ debateEnabled }),
      setRoundLimit: (roundLimit) => set({ roundLimit }),
      startDebate: (threadKey, debate) =>
        set((state) => ({ debates: { ...state.debates, [threadKey]: debate } })),
      updateDebate: (threadKey, update) =>
        set((state) => {
          const current = state.debates[threadKey];
          return current ? { debates: { ...state.debates, [threadKey]: update(current) } } : state;
        }),
      endDebate: (threadKey) =>
        set((state) => {
          if (!(threadKey in state.debates)) return state;
          const { [threadKey]: _ended, ...debates } = state.debates;
          return { debates };
        }),
    }),
    {
      name: "t3code:room:v1",
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
      partialize: (state) => ({ debateEnabled: state.debateEnabled, roundLimit: state.roundLimit }),
    },
  ),
);
