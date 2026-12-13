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

import type { RoomPlan, RoomSeats, Pause } from "./roomPlan";
import type { RoomRole } from "./components/chat/roomProtocol";
import { resolveStorage } from "./lib/storage";

/** Rounds a debate may run; null keeps it going until the user returns. */
export const ROOM_ROUND_LIMITS = [3, 5, 10, null] as const;
export type RoomRoundLimit = (typeof ROOM_ROUND_LIMITS)[number];

export interface RoomSpeaker {
  readonly selection: ModelSelection;
  readonly label: string;
  readonly skip?: Pause | undefined;
  /** Set when the room gives out roles. */
  readonly role?: RoomRole | undefined;
}

/** A debate in progress in one thread. It lives in memory: a reload ends it. */
export interface RoomDebate {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly speakers: ReadonlyArray<RoomSpeaker>;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  /** The round being spoken now; the user's message opens round 1. */
  readonly round: number;
  readonly priorRuns?: number;
  readonly currentSize?: number;
  /** The user message that opened the room turn; the debate is every run from it on. */
  readonly openingMessageId: MessageId;
  /** Latest round's hand-offs, including sends not yet visible in the subscription. */
  readonly handOffIds: readonly MessageId[];
}

interface RoomStore {
  readonly plans: Readonly<Record<string, RoomPlan | undefined>>;
  readonly seats: Readonly<Record<string, RoomSeats | undefined>>;
  readonly setPlan: (key: string, plan: RoomPlan | undefined) => void;
  readonly setSeats: (key: string, seats: RoomSeats) => void;
  /** Whether a room keeps debating after every model answered once. */
  readonly debateEnabled: boolean;
  readonly roundLimit: RoomRoundLimit;
  /** Whether seats get roles: the first proposes, the others attack, the last of three rules. */
  readonly rolesEnabled: boolean;
  /** Whether a finished debate closes with one speaker's summary. */
  readonly summaryEnabled: boolean;
  /** Whether a room offers the side-by-side view of its answers. */
  readonly compareEnabled: boolean;
  readonly setRolesEnabled: (enabled: boolean) => void;
  readonly setSummaryEnabled: (enabled: boolean) => void;
  readonly setCompareEnabled: (enabled: boolean) => void;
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
      rolesEnabled: false,
      summaryEnabled: true,
      compareEnabled: false,
      setRolesEnabled: (rolesEnabled) => set({ rolesEnabled }),
      setSummaryEnabled: (summaryEnabled) => set({ summaryEnabled }),
      setCompareEnabled: (compareEnabled) => set({ compareEnabled }),
      debates: {},
      plans: {},
      seats: {},
      setPlan: (key, plan) => set((state) => ({ plans: { ...state.plans, [key]: plan } })),
      setSeats: (key, seats) => set((state) => ({ seats: { ...state.seats, [key]: seats } })),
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
      partialize: (state) => ({
        seats: state.seats,
        debateEnabled: state.debateEnabled,
        roundLimit: state.roundLimit,
        rolesEnabled: state.rolesEnabled,
        summaryEnabled: state.summaryEnabled,
        compareEnabled: state.compareEnabled,
      }),
    },
  ),
);
