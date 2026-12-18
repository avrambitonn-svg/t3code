import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type { DraftId } from "../composerDraftStore";
import { resolveStorage } from "../lib/storage";
import { randomUUID } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import {
  defaultMemberColor,
  memberInitial,
  SHARED_ROOM_COLORS,
  type SharedRoomRosterStamp,
} from "./sharedRoomIdentity";

export interface FriendMemberProfile {
  readonly username: string;
  readonly color: string;
}

export interface SharedRoomRecord {
  readonly roomId: string;
  readonly title: string;
  readonly hostEnvironmentId: EnvironmentId;
  readonly threadId: ThreadId | null;
  readonly draftId: DraftId | null;
  readonly memberEnvironmentIds: ReadonlyArray<EnvironmentId>;
  readonly membersSnapshot: Readonly<Record<string, FriendMemberProfile>>;
  readonly createdAt: string;
}

export interface SharedRoomDialogRequest {
  readonly tab?: "room" | "join" | "friends" | undefined;
  readonly threadRef?: ScopedThreadRef | null | undefined;
  readonly draftId?: DraftId | null | undefined;
  readonly defaultEnvironmentId?: EnvironmentId | null | undefined;
}

interface SharedRoomStoreState {
  readonly selfUsername: string;
  readonly selfColor: string;
  readonly friendProfiles: Readonly<Record<string, FriendMemberProfile>>;
  readonly roomsById: Readonly<Record<string, SharedRoomRecord>>;
  readonly dialogRequest: SharedRoomDialogRequest | null;
  readonly setSelfProfile: (input: { readonly username?: string; readonly color?: string }) => void;
  readonly setFriendProfile: (
    environmentId: EnvironmentId,
    input: { readonly username?: string; readonly color?: string },
  ) => void;
  readonly upsertRoom: (room: SharedRoomRecord) => void;
  readonly createOrUpdateRoomForTarget: (input: {
    readonly hostEnvironmentId: EnvironmentId;
    readonly threadId: ThreadId | null;
    readonly draftId: DraftId | null;
    readonly title: string;
    readonly memberEnvironmentIds: ReadonlyArray<EnvironmentId>;
    readonly membersSnapshot?: Readonly<Record<string, FriendMemberProfile>>;
  }) => SharedRoomRecord;
  readonly promoteDraftRoom: (
    draftId: DraftId,
    threadId: ThreadId,
    hostEnvironmentId: EnvironmentId,
  ) => void;
  readonly removeRoom: (roomId: string) => void;
  readonly ingestRosterStamp: (stamp: SharedRoomRosterStamp) => void;
  readonly openDialog: (request?: SharedRoomDialogRequest) => void;
  readonly closeDialog: () => void;
}

function uniqueEnvironmentIds(ids: ReadonlyArray<EnvironmentId>): ReadonlyArray<EnvironmentId> {
  const seen = new Set<EnvironmentId>();
  const result: EnvironmentId[] = [];
  for (const id of ids) {
    if (!seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

export const sharedRoomsByThreadIdAtom = Atom.make<ReadonlyMap<ThreadId, SharedRoomRecord>>(
  new Map(),
).pipe(Atom.keepAlive);

function buildRoomsByThreadIdMap(
  roomsById: Readonly<Record<string, SharedRoomRecord>>,
): ReadonlyMap<ThreadId, SharedRoomRecord> {
  const map = new Map<ThreadId, SharedRoomRecord>();
  for (const room of Object.values(roomsById)) {
    if (room.threadId !== null) {
      map.set(room.threadId, room);
    }
  }
  return map;
}

export const useSharedRoomStore = create<SharedRoomStoreState>()(
  persist(
    (set, get) => ({
      selfUsername: "",
      selfColor: SHARED_ROOM_COLORS[0],
      friendProfiles: {},
      roomsById: {},
      dialogRequest: null,
      setSelfProfile: (input) =>
        set((state) => ({
          selfUsername: input.username !== undefined ? input.username : state.selfUsername,
          selfColor: input.color !== undefined ? input.color : state.selfColor,
        })),
      setFriendProfile: (environmentId, input) =>
        set((state) => {
          const existing = state.friendProfiles[environmentId];
          const nextProfile: FriendMemberProfile = {
            username: input.username !== undefined ? input.username : (existing?.username ?? ""),
            color:
              input.color !== undefined
                ? input.color
                : (existing?.color ?? defaultMemberColor(environmentId)),
          };
          return {
            friendProfiles: {
              ...state.friendProfiles,
              [environmentId]: nextProfile,
            },
          };
        }),
      upsertRoom: (room) =>
        set((state) => ({
          roomsById: {
            ...state.roomsById,
            [room.roomId]: {
              ...room,
              memberEnvironmentIds: uniqueEnvironmentIds([
                room.hostEnvironmentId,
                ...room.memberEnvironmentIds,
              ]),
            },
          },
        })),
      createOrUpdateRoomForTarget: (input) => {
        const state = get();
        const existing = Object.values(state.roomsById).find(
          (candidate) =>
            (input.threadId !== null && candidate.threadId === input.threadId) ||
            (input.draftId !== null && candidate.draftId === input.draftId),
        );
        const roomId = existing?.roomId ?? input.threadId ?? randomUUID();
        const mergedMembers = uniqueEnvironmentIds([
          input.hostEnvironmentId,
          ...input.memberEnvironmentIds,
        ]);
        const mergedSnapshot: Record<string, FriendMemberProfile> = {
          ...(existing?.membersSnapshot ?? {}),
          ...(input.membersSnapshot ?? {}),
        };
        for (const envId of mergedMembers) {
          const profile = state.friendProfiles[envId];
          if (profile && profile.username.trim().length > 0) {
            mergedSnapshot[envId] = profile;
          }
        }
        const record: SharedRoomRecord = {
          roomId,
          title: input.title.trim() || existing?.title || "Shared room",
          hostEnvironmentId: existing?.hostEnvironmentId ?? input.hostEnvironmentId,
          threadId: input.threadId ?? existing?.threadId ?? null,
          draftId: input.draftId ?? existing?.draftId ?? null,
          memberEnvironmentIds: mergedMembers,
          membersSnapshot: mergedSnapshot,
          createdAt: existing?.createdAt ?? new Date().toISOString(),
        };
        set((prev) => ({
          roomsById: {
            ...prev.roomsById,
            [roomId]: record,
          },
        }));
        return record;
      },
      promoteDraftRoom: (draftId, threadId, hostEnvironmentId) =>
        set((state) => {
          const existing = Object.values(state.roomsById).find(
            (candidate) => candidate.draftId === draftId || candidate.threadId === threadId,
          );
          if (!existing) return state;
          const updated: SharedRoomRecord = {
            ...existing,
            hostEnvironmentId,
            threadId,
            draftId: null,
            memberEnvironmentIds: uniqueEnvironmentIds([
              hostEnvironmentId,
              ...existing.memberEnvironmentIds,
            ]),
          };
          return {
            roomsById: {
              ...state.roomsById,
              [existing.roomId]: updated,
            },
          };
        }),
      removeRoom: (roomId) =>
        set((state) => {
          if (!(roomId in state.roomsById)) return state;
          const { [roomId]: _removed, ...rest } = state.roomsById;
          return { roomsById: rest };
        }),
      ingestRosterStamp: (stamp) =>
        set((state) => {
          const threadId = ThreadId.make(stamp.threadId);
          const hostEnvironmentId = EnvironmentId.make(stamp.hostEnvironmentId);
          const existing =
            state.roomsById[stamp.roomId] ??
            Object.values(state.roomsById).find((candidate) => candidate.threadId === threadId);
          if (
            !existing ||
            existing.threadId !== threadId ||
            existing.hostEnvironmentId !== hostEnvironmentId
          )
            return state;
          const roomId = existing.roomId;
          const snapshot: Record<string, FriendMemberProfile> = {
            ...(existing?.membersSnapshot ?? {}),
          };
          const memberIds: EnvironmentId[] = [
            hostEnvironmentId,
            ...(existing?.memberEnvironmentIds ?? []),
          ];
          const nextFriendProfiles = { ...state.friendProfiles };
          for (const member of stamp.members) {
            const envId = EnvironmentId.make(member.environmentId);
            if (!existing.memberEnvironmentIds.includes(envId)) continue;
            memberIds.push(envId);
            if (member.username.trim()) {
              snapshot[envId] = {
                username: member.username.trim(),
                color: member.color || defaultMemberColor(envId),
              };
              if (!nextFriendProfiles[envId]?.username) {
                nextFriendProfiles[envId] = snapshot[envId]!;
              }
            }
          }
          const updated: SharedRoomRecord = {
            roomId,
            title: stamp.title.trim() || existing?.title || "Shared room",
            hostEnvironmentId: existing?.hostEnvironmentId ?? hostEnvironmentId,
            threadId,
            draftId: existing?.draftId ?? null,
            memberEnvironmentIds: uniqueEnvironmentIds(memberIds),
            membersSnapshot: snapshot,
            createdAt: existing?.createdAt ?? new Date().toISOString(),
          };
          return {
            friendProfiles: nextFriendProfiles,
            roomsById: {
              ...state.roomsById,
              [roomId]: updated,
            },
          };
        }),
      openDialog: (request = {}) => set({ dialogRequest: request }),
      closeDialog: () => set({ dialogRequest: null }),
    }),
    {
      name: "t3code:shared-rooms:v1",
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
      partialize: (state) => ({
        selfUsername: state.selfUsername,
        selfColor: state.selfColor,
        friendProfiles: state.friendProfiles,
        roomsById: state.roomsById,
      }),
      onRehydrateStorage: () => (state) => {
        if (state) {
          appAtomRegistry.set(sharedRoomsByThreadIdAtom, buildRoomsByThreadIdMap(state.roomsById));
        }
      },
    },
  ),
);

// Keep the Effect Atom synchronized with Zustand room changes.
let previousRoomsById = useSharedRoomStore.getState().roomsById;
appAtomRegistry.set(sharedRoomsByThreadIdAtom, buildRoomsByThreadIdMap(previousRoomsById));
useSharedRoomStore.subscribe((state) => {
  if (state.roomsById !== previousRoomsById) {
    previousRoomsById = state.roomsById;
    appAtomRegistry.set(sharedRoomsByThreadIdAtom, buildRoomsByThreadIdMap(state.roomsById));
  }
});

export function findSharedRoomForTarget(
  roomsById: Readonly<Record<string, SharedRoomRecord>>,
  target: {
    readonly threadId?: ThreadId | null | undefined;
    readonly draftId?: DraftId | null | undefined;
  },
): SharedRoomRecord | null {
  for (const room of Object.values(roomsById)) {
    if (target.threadId && room.threadId === target.threadId) return room;
    if (target.draftId && room.draftId === target.draftId) return room;
  }
  return null;
}

export function resolveRoomMemberDisplay(input: {
  readonly environmentId: EnvironmentId;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly fallbackLabel: string;
  readonly selfUsername: string;
  readonly selfColor: string;
  readonly friendProfiles: Readonly<Record<string, FriendMemberProfile>>;
  readonly room?: SharedRoomRecord | null | undefined;
}): {
  readonly username: string;
  readonly initial: string;
  readonly color: string;
  readonly isSelf: boolean;
} {
  const isSelf =
    input.primaryEnvironmentId !== null && input.environmentId === input.primaryEnvironmentId;
  const fromFriend = input.friendProfiles[input.environmentId];
  const fromSnapshot = input.room?.membersSnapshot[input.environmentId];
  if (isSelf) {
    const username =
      input.selfUsername.trim() ||
      fromSnapshot?.username.trim() ||
      input.fallbackLabel.trim() ||
      "Me";
    const color = input.selfColor || SHARED_ROOM_COLORS[0];
    return {
      username,
      initial: memberInitial(username),
      color,
      isSelf: true,
    };
  }
  const username =
    fromFriend?.username.trim() ||
    fromSnapshot?.username.trim() ||
    input.fallbackLabel.trim() ||
    "Friend";
  const color = fromFriend?.color || fromSnapshot?.color || defaultMemberColor(input.environmentId);
  return {
    username,
    initial: memberInitial(username),
    color,
    isSelf: false,
  };
}
