import { RoomHistory } from "../../sharedRooms/RoomHistory";
import { BoardButton } from "../../sharedRooms/AIWorkspace";
import { PeopleButton } from "../../sharedRooms/PeoplePanel";
import {
  forgetHistory,
  validCode,
  pairChat,
  showChat,
  disconnectChat,
} from "../../sharedRooms/sideChat";
import { useComposerDraftStore, type DraftId } from "../../composerDraftStore";
import { useNavigate, useParams } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthAccessWriteScope,
  AuthOrchestrationReadScope,
  AuthOrchestrationOperateScope,
  EnvironmentId,
  ThreadId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  CheckIcon,
  CopyIcon,
  LinkIcon,
  Trash2Icon,
  UserPlusIcon,
  UsersRoundIcon,
} from "lucide-react";
import { useState } from "react";

import { connectPairing as connectPairingAtom } from "~/connection/onboarding";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { m as resolveMessage } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import {
  isProviderInstancePickerReady,
  isProviderInstancePickerVisible,
  providerInstanceEntriesFor,
} from "../../providerInstances";
import {
  defaultMemberColor,
  encodeSharedRoomInvite,
  memberInitial,
  parseSharedRoomInvite,
  SHARED_ROOM_COLORS,
} from "../../sharedRooms/sharedRoomIdentity";
import {
  findSharedRoomForTarget,
  resolveRoomMemberDisplay,
  useSharedRoomStore,
  type FriendMemberProfile,
  type SharedRoomDialogRequest,
} from "../../sharedRooms/sharedRoomStore";
import { authEnvironment } from "../../state/auth";
import { desktopNetworkAccessStateAtom } from "../../state/desktopNetworkAccess";
import {
  useEnvironmentProviders,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import {
  parseRemotePairingFields,
  resolveAdvertisedEndpointPairingUrl,
  selectPairingEndpoint,
} from "../settings/ConnectionsSettings.logic";
import { resolveDesktopPairingUrl } from "../settings/pairingUrls";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { AgentAvatar } from "./AgentAvatar";
import { AgentOwnerBadge, SharedRoomMemberStack } from "./AgentOwnerBadge";

function reachableServer(value: string) {
  try {
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      /^(localhost|127\..*|0\.0\.0\.0|\[::1?\])$/i.test(url.hostname)
    )
      return "";
    return url.origin;
  } catch {
    return "";
  }
}

export function SharedRoomHeaderIndicator({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const roomsById = useSharedRoomStore((state) => state.roomsById);
  const selfUsername = useSharedRoomStore((state) => state.selfUsername);
  const selfColor = useSharedRoomStore((state) => state.selfColor);
  const friendProfiles = useSharedRoomStore((state) => state.friendProfiles);
  const openDialog = useSharedRoomStore((state) => state.openDialog);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();

  const room = findSharedRoomForTarget(roomsById, { threadId: threadRef.threadId });
  if (!room) return null;

  const envLabels = new Map(environments.map((env) => [env.environmentId, env.label] as const));
  const members = room.memberEnvironmentIds.map((envId) => {
    const display = resolveRoomMemberDisplay({
      environmentId: envId,
      primaryEnvironmentId,
      fallbackLabel: envLabels.get(envId) ?? "",
      selfUsername,
      selfColor,
      friendProfiles,
      room,
    });
    return { key: envId, ...display };
  });

  return (
    <div className="flex shrink-0 items-center gap-1">
      <BoardButton id={room.roomId} />
      <PeopleButton id={room.roomId} />
      <Button
        type="button"
        size="xs"
        variant="outline"
        onClick={() =>
          openDialog({
            tab: "room",
            threadRef,
            defaultEnvironmentId: threadRef.environmentId,
          })
        }
      >
        <SharedRoomMemberStack members={members} size="xs" />
        <span className="max-w-28 truncate text-xs">{room.title}</span>
      </Button>
    </div>
  );
}

export function SharedRoomDialogHost() {
  const request = useSharedRoomStore((state) => state.dialogRequest);
  const closeDialog = useSharedRoomStore((state) => state.closeDialog);
  if (request === null) return null;
  return <SharedRoomDialog request={request} onClose={closeDialog} />;
}

function ColorSwatchPicker({
  selected,
  onSelect,
}: {
  readonly selected: string;
  readonly onSelect: (color: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {SHARED_ROOM_COLORS.map((color) => {
        const active = selected.toLowerCase() === color.toLowerCase();
        return (
          <button
            key={color}
            type="button"
            aria-pressed={active}
            aria-label={color}
            onClick={() => onSelect(color)}
            style={{ backgroundColor: color }}
            className={cn(
              "size-5 shrink-0 cursor-pointer rounded-full border transition-transform outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active ? "scale-110 border-foreground ring-2 ring-foreground/30" : "border-black/15",
            )}
          />
        );
      })}
    </div>
  );
}

function SharedRoomDialog({
  request,
  onClose,
}: {
  readonly request: SharedRoomDialogRequest;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const providersByEnvironment = useEnvironmentProviders();
  const roomsById = useSharedRoomStore((state) => state.roomsById);
  const selfUsername = useSharedRoomStore((state) => state.selfUsername);
  const selfColor = useSharedRoomStore((state) => state.selfColor);
  const friendProfiles = useSharedRoomStore((state) => state.friendProfiles);
  const setSelfProfile = useSharedRoomStore((state) => state.setSelfProfile);
  const setFriendProfile = useSharedRoomStore((state) => state.setFriendProfile);
  const createOrUpdateRoomForTarget = useSharedRoomStore(
    (state) => state.createOrUpdateRoomForTarget,
  );
  const upsertRoom = useSharedRoomStore((state) => state.upsertRoom);
  const removeRoom = useSharedRoomStore((state) => state.removeRoom);

  const connectPairing = useAtomCommand(connectPairingAtom, { reportFailure: false });
  const createPairingCredential = useAtomCommand(authEnvironment.createPairingCredential, {
    reportFailure: false,
  });

  const desktopBridge = typeof window !== "undefined" ? window.desktopBridge : undefined;
  const desktopNetwork = useEnvironmentQuery(
    desktopBridge ? desktopNetworkAccessStateAtom : null,
    messages,
  );

  const hostEnvironmentId =
    request.threadRef?.environmentId ??
    request.defaultEnvironmentId ??
    primaryEnvironmentId ??
    environments[0]?.environmentId ??
    null;

  const route = useParams({ strict: false });
  const targetDraftId = request.draftId ?? (route.draftId as DraftId | undefined) ?? null;
  const draftSession = useComposerDraftStore((store) =>
    targetDraftId ? store.getDraftSession(targetDraftId) : null,
  );
  const targetThreadId = request.threadRef?.threadId ?? draftSession?.threadId ?? null;
  const existingRoom = findSharedRoomForTarget(roomsById, {
    threadId: targetThreadId,
    draftId: targetDraftId,
  });

  const [simple, setSimple] = useState(request.tab !== "join" && !request.threadRef);
  const [quickCode, setQuickCode] = useState("");
  const [quickError, setQuickError] = useState("");
  const [activeTab, setActiveTab] = useState<"room" | "join">(
    request.tab === "join" ? "join" : "room",
  );
  const [roomTitle, setRoomTitle] = useState(existingRoom?.title ?? gt`חדר משותף`);
  const [selectedEnvIds, setSelectedEnvIds] = useState<ReadonlyArray<EnvironmentId>>(() => {
    if (existingRoom) return existingRoom.memberEnvironmentIds;
    return primaryEnvironmentId ? [primaryEnvironmentId] : [];
  });

  const detectedEndpointUrl = (() => {
    const advertised = desktopNetwork.data?.advertisedEndpoints ?? [];
    const chosen = selectPairingEndpoint(advertised, null);
    if (chosen) {
      const sample = resolveAdvertisedEndpointPairingUrl(chosen, "token");
      try {
        return reachableServer(sample);
      } catch {
        return "";
      }
    }
    if (
      typeof window !== "undefined" &&
      window.location.hostname !== "localhost" &&
      window.location.hostname !== "127.0.0.1"
    ) {
      return reachableServer(window.location.origin);
    }
    return "";
  })();

  const [customServerUrl, setCustomServerUrl] = useState<string | null>(null);
  const [generatedInvite, setGeneratedInvite] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [creatingInvite, setCreatingInvite] = useState(false);

  const [joinInput, setJoinInput] = useState("");
  const [joinPairingCode, setJoinPairingCode] = useState("");
  const [joinFriendName, setJoinFriendName] = useState("");
  const [joinFriendColor, setJoinFriendColor] = useState<string>(SHARED_ROOM_COLORS[1]);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: "room invite",
      unavailableMessage: msg("Clipboard API is unavailable while copying room invite."),
      failureMessage: msg("Failed to copy room invite to the clipboard."),
    },
  });

  const primaryEnv = environments.find((env) => env.environmentId === primaryEnvironmentId);
  const effectiveSelfName = selfUsername.trim() || primaryEnv?.label || gt`Me`;
  const selfOwnerPreview = {
    username: effectiveSelfName,
    initial: memberInitial(effectiveSelfName),
    color: selfColor,
  };

  const friendEnvironments = environments.filter(
    (env) => env.environmentId !== (primaryEnvironmentId ?? hostEnvironmentId),
  );

  const toggleFriendInRoom = (envId: EnvironmentId, included: boolean) => {
    setSelectedEnvIds((current) => {
      if (included) {
        return current.includes(envId) ? current : [...current, envId];
      }
      return current.filter((id) => id !== envId);
    });
  };

  const saveRoom = () => {
    if (!hostEnvironmentId) return null;
    const snapshot: Record<string, FriendMemberProfile> = {};
    if (primaryEnvironmentId) {
      snapshot[primaryEnvironmentId] = {
        username: effectiveSelfName,
        color: selfColor,
      };
    }
    for (const env of friendEnvironments) {
      const profile = friendProfiles[env.environmentId];
      snapshot[env.environmentId] = {
        username: profile?.username.trim() || env.label || gt`Friend`,
        color: profile?.color || defaultMemberColor(env.environmentId),
      };
    }
    return createOrUpdateRoomForTarget({
      hostEnvironmentId,
      threadId: targetThreadId,
      draftId: targetDraftId,
      title: roomTitle.trim() || gt`חדר משותף`,
      memberEnvironmentIds: selectedEnvIds,
      membersSnapshot: snapshot,
    });
  };

  const quick = (join: boolean, relay = true) => {
    if (!selfUsername.trim()) {
      setQuickError("כתבו את השם שיופיע לצד המודל שלכם.");
      return;
    }
    if (join && !validCode(quickCode)) {
      setQuickError("הדביקו את הקוד המלא שקיבלתם מהחבר, שמתחיל ב־YR- או YH-");
      return;
    }
    const room = existingRoom ?? saveRoom();
    if (!room) return;
    showChat(room.roomId, true);
    void pairChat(room.roomId, join ? quickCode : undefined, relay);
    onClose();
  };
  const handleSaveAndClose = () => {
    saveRoom();
    toastManager.add(
      stackedThreadToast({
        type: "success",
        title: gt`החדר נשמר`,
        description: gt`אפשר לבחור את הסוכנים מתוך השיחה.`,
      }),
    );
    onClose();
  };

  const handleCreateInvite = async (kind: "room" | "friend") => {
    const shareEnvId = primaryEnvironmentId ?? hostEnvironmentId;
    if (!shareEnvId) return;
    if (kind === "room" && (!targetThreadId || shareEnvId !== hostEnvironmentId)) {
      setInviteError("בחרו פרויקט ושיחה במחשב המארח לפני יצירת ההזמנה.");
      return;
    }
    setInviteError(null);
    const baseOrigin = reachableServer(customServerUrl ?? detectedEndpointUrl);
    if (!baseOrigin) {
      setInviteError(
        gt`נדרשת כתובת רשת של T3 שהחבר יכול לפתוח. בדקו בהגדרות החיבורים שהגישה דרך הרשת פעילה.`,
      );
      return;
    }
    const scopes = [AuthOrchestrationReadScope, AuthOrchestrationOperateScope].filter((scope) =>
      readEnvironmentScope(shareEnvId, scope),
    );
    if (!readEnvironmentScope(shareEnvId, AuthAccessWriteScope) || scopes.length !== 2) {
      setInviteError(gt`This session cannot mint pairing invites.`);
      return;
    }

    setCreatingInvite(true);
    const savedRoom = kind === "room" ? saveRoom() : existingRoom;
    const credResult = await createPairingCredential({
      environmentId: shareEnvId,
      input: {
        label: `Shared room · ${roomTitle.trim() || effectiveSelfName}`,
        scopes,
      },
    });

    if (credResult._tag === "Failure") {
      setCreatingInvite(false);
      if (!isAtomCommandInterrupted(credResult)) {
        const error = squashAtomCommandFailure(credResult);
        setInviteError(
          error instanceof Error
            ? (thrownErrorMessage(error, resolveMessage) ?? error.message)
            : gt`Could not create invite.`,
        );
      }
      return;
    }

    let pairingUrl = "";
    try {
      pairingUrl = resolveDesktopPairingUrl(baseOrigin, credResult.value.credential);
    } catch {
      setCreatingInvite(false);
      setInviteError(gt`Invalid server URL. Include http:// or https:// and port.`);
      return;
    }

    setCreatingInvite(false);
    const code = encodeSharedRoomInvite({
      kind,
      version: 1,
      roomId: savedRoom?.roomId,
      title: savedRoom?.title ?? roomTitle.trim(),
      hostEnvironmentId: shareEnvId,
      threadId: savedRoom?.threadId ?? targetThreadId ?? undefined,
      username: effectiveSelfName,
      color: selfColor,
      pairingUrl,
    });
    setGeneratedInvite(code);
    copyToClipboard(code);
  };

  const handleJoinInputChange = (value: string) => {
    setJoinInput(value);
    setJoinError(null);
    const parsed = parseSharedRoomInvite(value);
    if (parsed) {
      setJoinFriendName(parsed.username);
      setJoinFriendColor(parsed.color);
    }
  };

  const handleJoinOrConnectFriend = async () => {
    setJoinError(null);
    const trimmed = joinInput.trim();
    if (!trimmed) {
      setJoinError(gt`Paste a room invite code or pairing URL from your friend.`);
      return;
    }

    const parsedInvite = parseSharedRoomInvite(trimmed);
    const pairingTargetHost = parsedInvite?.pairingUrl ?? trimmed;

    let remoteFields: ReturnType<typeof parseRemotePairingFields>;
    try {
      remoteFields = parseRemotePairingFields({
        host: pairingTargetHost,
        pairingCode: parsedInvite?.pairingUrl ? "" : joinPairingCode,
      });
    } catch (error) {
      setJoinError(
        error instanceof Error
          ? (thrownErrorMessage(error, resolveMessage) ?? error.message)
          : gt`Invalid invite code or pairing URL.`,
      );
      return;
    }

    setJoining(true);
    const pairResult = await connectPairing({
      ...remoteFields,
      ...(parsedInvite
        ? { expectedEnvironmentId: EnvironmentId.make(parsedInvite.hostEnvironmentId) }
        : {}),
    });
    setJoining(false);

    if (pairResult._tag === "Failure") {
      if (!isAtomCommandInterrupted(pairResult)) {
        const error = squashAtomCommandFailure(pairResult);
        setJoinError(
          error instanceof Error
            ? (thrownErrorMessage(error, resolveMessage) ?? error.message)
            : gt`Could not connect to friend's T3 Code.`,
        );
      }
      return;
    }

    const connectedEnvId = pairResult.value;
    const friendName = joinFriendName.trim() || parsedInvite?.username || gt`Friend`;
    const friendColor =
      joinFriendColor || parsedInvite?.color || defaultMemberColor(connectedEnvId);

    setFriendProfile(connectedEnvId, {
      username: friendName,
      color: friendColor,
    });

    if (parsedInvite?.kind === "room" && parsedInvite.threadId) {
      const joinedThreadId = ThreadId.make(parsedInvite.threadId);
      const roomHostEnvId = connectedEnvId;
      const memberIds = primaryEnvironmentId
        ? [roomHostEnvId, primaryEnvironmentId]
        : [roomHostEnvId];
      const snapshot: Record<string, FriendMemberProfile> = {
        [roomHostEnvId]: { username: friendName, color: friendColor },
      };
      if (primaryEnvironmentId) {
        snapshot[primaryEnvironmentId] = {
          username: effectiveSelfName,
          color: selfColor,
        };
      }
      upsertRoom({
        roomId: parsedInvite.roomId ?? joinedThreadId,
        title: parsedInvite.title ?? gt`חדר משותף`,
        hostEnvironmentId: roomHostEnvId,
        threadId: joinedThreadId,
        draftId: null,
        memberEnvironmentIds: memberIds,
        membersSnapshot: snapshot,
        createdAt: new Date().toISOString(),
      });
      toastManager.add(
        stackedThreadToast({
          type: "success",
          title: gt`Joined shared room`,
          description: gt`Connected to ${{ name: friendName }}'s room. Both of your agents are ready!`,
        }),
      );
      onClose();
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(roomHostEnvId, joinedThreadId)),
      });
      return;
    }

    setSelectedEnvIds((current) =>
      current.includes(connectedEnvId) ? current : [...current, connectedEnvId],
    );
    if (hostEnvironmentId && (targetThreadId || targetDraftId)) {
      createOrUpdateRoomForTarget({
        hostEnvironmentId,
        threadId: targetThreadId,
        draftId: targetDraftId,
        title: roomTitle.trim() || gt`חדר משותף`,
        memberEnvironmentIds: [...selectedEnvIds, connectedEnvId],
        membersSnapshot: {
          [connectedEnvId]: { username: friendName, color: friendColor },
        },
      });
    }
    toastManager.add(
      stackedThreadToast({
        type: "success",
        title: gt`Friend connected`,
        description: gt`${{ name: friendName }}'s agents are now available in your shared rooms.`,
      }),
    );
    setJoinInput("");
    setJoinPairingCode("");
    setActiveTab("room");
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !creatingInvite && !joining) onClose();
      }}
    >
      <DialogPopup dir="rtl">
        {simple ? (
          <>
            <DialogHeader>
              <DialogTitle>חדר AI משותף</DialogTitle>
              <DialogDescription>
                כל אחד בוחר מודל מהחשבון שלו. התשובות מופיעות באותה שיחה, עם שם הבעלים ליד כל מודל.
                צ׳אט החברים נפרד. אין צורך בהגדרות רשת.
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <div className="space-y-4">
                {targetDraftId && targetThreadId ? (
                  <RoomHistory
                    open={async () => {
                      onClose();
                      return { draftId: targetDraftId, threadId: targetThreadId };
                    }}
                  />
                ) : null}
                <label className="block text-sm">
                  השם שלך
                  <Input
                    value={selfUsername}
                    maxLength={48}
                    placeholder="השם שיופיע ליד המודל שלך"
                    onChange={(e) => setSelfProfile({ username: e.target.value })}
                  />
                </label>
                <div className="rounded-xl border border-border p-4 space-y-2">
                  <label className="block text-sm">
                    שם החדר
                    <Input
                      value={roomTitle}
                      maxLength={80}
                      onChange={(e) => setRoomTitle(e.target.value)}
                    />
                  </label>
                  <strong>הזמנת חבר</strong>
                  <p className="text-xs text-muted-foreground">
                    לרשתות שונות בחרו חיבור דרך האינטרנט. שלחו את הקוד מהצ׳אט הצדדי לחבר בלבד.
                  </p>
                  <Button disabled={!targetThreadId} onClick={() => quick(false)}>
                    יצירת קוד דרך האינטרנט
                  </Button>
                  <Button
                    variant="outline"
                    disabled={!targetThreadId}
                    onClick={() => quick(false, false)}
                  >
                    חיבור ישיר (PeerJS)
                  </Button>
                </div>
                <div className="rounded-xl border border-border p-4 space-y-2">
                  <strong>קיבלת קוד?</strong>
                  <Input
                    dir="ltr"
                    value={quickCode}
                    onChange={(e) => setQuickCode(e.target.value)}
                    placeholder="YR-… / YH-…"
                  />
                  <Button
                    disabled={!targetThreadId || !quickCode.trim()}
                    onClick={() => quick(true)}
                  >
                    הצטרפות לחבר
                  </Button>
                </div>
                {quickError ? <p role="alert">{quickError}</p> : null}
                <p className="text-xs text-muted-foreground">
                  קוד YR מעביר תוכן מוצפן דרך שירות EMQX הציבורי. השירות רואה נתוני חיבור. קוד YH
                  מיועד לחיבור ישיר. דיוני המודלים נשמרים גם בשיחות המקומיות. הדיון וצ׳אט החברים
                  נשמרים במחשב הזה. שתפו את הקוד רק עם החבר.
                </p>
              </div>
            </DialogPanel>
            <DialogFooter>
              <Button variant="outline" onClick={() => setSimple(false)}>
                מתקדם · חיבור סביבות עבודה
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>
                <span className="flex items-center gap-2">
                  <UsersRoundIcon className="size-4" />
                  <T>שיחה משותפת</T>
                </span>
              </DialogTitle>
              <DialogDescription>
                כל משתתף בוחר את המודלים שלו. שתפו קוד רק עם אדם מהימן. הקוד מאפשר לקרוא ולהפעיל
                שיחות בכל הסביבה, כולל הפעלת סוכנים, גם מחוץ לחדר.
              </DialogDescription>
            </DialogHeader>

            <DialogPanel>
              <div className="space-y-4">
                <div className="flex items-center gap-1.5 border-b border-border pb-2.5">
                  <Button
                    type="button"
                    size="xs"
                    variant={activeTab === "room" ? "secondary" : "ghost"}
                    onClick={() => {
                      setGeneratedInvite(null);
                      setActiveTab("room");
                    }}
                  >
                    <UsersRoundIcon className="size-3.5" />
                    <T>פתיחת חדר והזמנת חבר</T>
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant={activeTab === "join" ? "secondary" : "ghost"}
                    onClick={() => {
                      setGeneratedInvite(null);
                      setActiveTab("join");
                    }}
                  >
                    <UserPlusIcon className="size-3.5" />
                    <T>הצטרפות לחבר</T>
                  </Button>
                </div>

                {activeTab === "room" ? (
                  <div className="space-y-4">
                    <div className="rounded-xl border border-border bg-muted/25 p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-foreground">
                          <T>השם והצבע שלך</T>
                        </span>
                        <AgentOwnerBadge owner={selfOwnerPreview} />
                      </div>
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <div className="min-w-0 flex-1">
                          <Input
                            value={selfUsername}
                            placeholder={primaryEnv?.label ?? gt`השם שלך`}
                            aria-label={gt`השם שלך`}
                            onChange={(event) =>
                              setSelfProfile({ username: event.currentTarget.value })
                            }
                          />
                        </div>
                        <ColorSwatchPicker
                          selected={selfColor}
                          onSelect={(color) => setSelfProfile({ color })}
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-foreground">
                        <T>שם החדר</T>
                      </label>
                      <Input
                        value={roomTitle}
                        placeholder={gt`חדר משותף`}
                        aria-label={gt`שם החדר`}
                        onChange={(event) => setRoomTitle(event.currentTarget.value)}
                      />
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-foreground">
                          <T>חברים וסוכנים בחדר</T>
                        </span>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => setActiveTab("join")}
                        >
                          <UserPlusIcon className="size-3" />
                          <T>הוספת חבר</T>
                        </Button>
                      </div>

                      {friendEnvironments.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground space-y-2">
                          <p>
                            <T>
                              עדיין אין חברים מחוברים. צרו קוד הזמנה למטה או הדביקו קוד בלשונית
                              ההצטרפות.
                            </T>
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {friendEnvironments.map((env) => {
                            const profile = friendProfiles[env.environmentId];
                            const friendName = profile?.username ?? env.label;
                            const friendColor =
                              profile?.color ?? defaultMemberColor(env.environmentId);
                            const included = selectedEnvIds.includes(env.environmentId);
                            const providers = providersByEnvironment.get(env.environmentId) ?? [];
                            const settings = env.serverConfig?.settings;
                            const readyEntries = settings
                              ? providerInstanceEntriesFor(providers, settings, null).filter(
                                  (entry) =>
                                    isProviderInstancePickerVisible(entry) &&
                                    isProviderInstancePickerReady(entry) &&
                                    entry.models.length > 0,
                                )
                              : [];
                            const ownerInfo = {
                              environmentId: env.environmentId,
                              rawInstanceId: readyEntries[0]?.instanceId ?? ("codex" as never),
                              username: friendName.trim() || env.label || gt`Friend`,
                              initial: memberInitial(friendName.trim() || env.label || "F"),
                              color: friendColor,
                              isSelf: false,
                            };

                            return (
                              <div
                                key={env.environmentId}
                                className="rounded-xl border border-border bg-card/50 p-3 space-y-2.5"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex min-w-0 items-center gap-2">
                                    <AgentOwnerBadge owner={ownerInfo} />
                                    <span className="truncate text-2xs text-muted-foreground">
                                      {env.connection.phase === "connected"
                                        ? gt`${{ count: readyEntries.length }} agents online`
                                        : env.connection.phase}
                                    </span>
                                  </div>
                                  <Switch
                                    size="sm"
                                    checked={included}
                                    onCheckedChange={(checked) =>
                                      toggleFriendInRoom(env.environmentId, checked)
                                    }
                                  />
                                </div>

                                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                                  <div className="min-w-0 flex-1">
                                    <Input
                                      value={friendName}
                                      placeholder={env.label || gt`שם החבר`}
                                      aria-label={gt`שם החבר`}
                                      onChange={(event) =>
                                        setFriendProfile(env.environmentId, {
                                          username: event.currentTarget.value,
                                        })
                                      }
                                    />
                                  </div>
                                  <ColorSwatchPicker
                                    selected={friendColor}
                                    onSelect={(color) =>
                                      setFriendProfile(env.environmentId, { color })
                                    }
                                  />
                                </div>

                                {readyEntries.length > 0 ? (
                                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                    {readyEntries.map((entry) => (
                                      <span
                                        key={entry.instanceId}
                                        className="inline-flex items-center gap-1.5 rounded-lg border border-border/70 bg-background/70 px-2 py-1 text-2xs"
                                      >
                                        <AgentAvatar
                                          size="xs"
                                          entry={{ ...entry, owner: ownerInfo }}
                                        />
                                        <span className="font-medium">{entry.displayName}</span>
                                      </span>
                                    ))}
                                  </div>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="rounded-xl border border-border bg-muted/20 p-3 space-y-2.5">
                      <div className="text-xs font-semibold text-foreground">
                        <T>הזמנת חבר לחדר</T>
                        <p className="text-xs text-muted-foreground">
                          קוד זה מחבר בין סביבות העבודה. לצ׳אט בלבד חזרו לצ׳אט חברים וצרו קוד קצר.
                        </p>
                        <p className="mt-1 text-xs font-normal text-muted-foreground">
                          אם אין כתובת, הפעילו גישה לרשת פרטית בהגדרות ← חיבורים. חזרו לכאן ובדקו
                          שהכתובת התמלאה. מחוץ לבית נדרשת רשת משותפת כמו Tailscale.
                        </p>
                      </div>
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => {
                          saveRoom();
                          onClose();
                          void navigate({ to: "/settings/connections" });
                        }}
                      >
                        פתיחת הגדרות חיבורים
                      </Button>
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <div className="min-w-0 flex-1">
                          <Input
                            dir="ltr"
                            value={customServerUrl ?? detectedEndpointUrl}
                            placeholder="כתובת שרת ברשת הפרטית"
                            aria-label={gt`Your reachable server URL`}
                            onChange={(event) => {
                              setCustomServerUrl(event.currentTarget.value);
                              setGeneratedInvite(null);
                              setInviteError(null);
                            }}
                          />
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={creatingInvite}
                          onClick={() => void handleCreateInvite("room")}
                        >
                          <LinkIcon className="size-3.5" />
                          <T>יצירת קוד הזמנה</T>
                        </Button>
                      </div>

                      {targetDraftId ? (
                        <p className="text-xs text-muted-foreground">
                          שלחו הודעה ראשונה בחדר לפני שהחבר פותח את ההזמנה. לחיבור הדדי, בקשו ממנו
                          גם את קוד הסוכנים שלו.
                        </p>
                      ) : null}
                      {generatedInvite ? (
                        <div className="flex items-center gap-2">
                          <div className="min-w-0 flex-1">
                            <Input
                              readOnly
                              value={generatedInvite}
                              aria-label={gt`Room invite code`}
                              onFocus={(event) => event.currentTarget.select()}
                            />
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => copyToClipboard(generatedInvite)}
                          >
                            {isCopied ? <CheckIcon /> : <CopyIcon />}
                            {isCopied ? gt`הועתק` : gt`העתקה`}
                          </Button>
                        </div>
                      ) : null}

                      {inviteError ? (
                        <p role="alert" className="text-xs text-destructive">
                          {inviteError}
                        </p>
                      ) : null}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-foreground">
                        <T>קוד הזמנה או קישור לחיבור מ־T3 Code</T>
                      </label>
                      <Input
                        value={joinInput}
                        placeholder="T3ROOM1:... / https://... / http://100.x.y.z:3773"
                        aria-label={gt`Friend's room invite code or pairing URL`}
                        onChange={(event) => handleJoinInputChange(event.currentTarget.value)}
                      />
                    </div>

                    {parseSharedRoomInvite(joinInput) === null && !joinInput.includes("token=") ? (
                      <div className="space-y-1.5">
                        <label className="block text-xs font-semibold text-foreground">
                          <T>קוד צימוד נפרד, אם נדרש</T>
                        </label>
                        <Input
                          value={joinPairingCode}
                          placeholder={gt`Optional when pasting a full invite code or URL`}
                          aria-label={gt`Pairing code`}
                          onChange={(event) => setJoinPairingCode(event.currentTarget.value)}
                        />
                      </div>
                    ) : null}

                    <div className="rounded-xl border border-border bg-muted/25 p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-foreground">
                          <T>שם וצבע לזיהוי הסוכנים של החבר</T>
                        </span>
                        <AgentOwnerBadge
                          owner={{
                            username: joinFriendName.trim() || gt`Friend`,
                            initial: memberInitial(joinFriendName.trim() || "F"),
                            color: joinFriendColor,
                          }}
                        />
                      </div>
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <div className="min-w-0 flex-1">
                          <Input
                            value={joinFriendName}
                            placeholder={gt`שם החבר`}
                            aria-label={gt`שם החבר`}
                            onChange={(event) => setJoinFriendName(event.currentTarget.value)}
                          />
                        </div>
                        <ColorSwatchPicker
                          selected={joinFriendColor}
                          onSelect={setJoinFriendColor}
                        />
                      </div>
                    </div>

                    <div className="rounded-xl border border-border bg-muted/20 p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-foreground">
                          <T>שיתוף הסוכנים שלך עם החבר</T>
                        </span>
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          disabled={creatingInvite}
                          onClick={() => void handleCreateInvite("friend")}
                        >
                          <CopyIcon className="size-3" />
                          <T>העתקת קוד הסוכנים שלי</T>
                        </Button>
                      </div>
                      {generatedInvite ? (
                        <Input
                          readOnly
                          value={generatedInvite}
                          aria-label={gt`My agents code`}
                          onFocus={(event) => event.currentTarget.select()}
                        />
                      ) : null}
                    </div>

                    {joinError ? (
                      <p role="alert" className="text-xs text-destructive">
                        {joinError}
                      </p>
                    ) : null}
                  </div>
                )}
              </div>
            </DialogPanel>

            <DialogFooter>
              <Button size="sm" variant="ghost" onClick={() => setSimple(true)}>
                צ׳אט חברים
              </Button>
              {activeTab === "room" && existingRoom ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    disconnectChat(existingRoom.roomId);
                    void forgetHistory(existingRoom.roomId);
                    removeRoom(existingRoom.roomId);
                    onClose();
                  }}
                >
                  <Trash2Icon className="size-3.5" />
                  <T>הסרת החדר מהרשימה המקומית</T>
                </Button>
              ) : null}
              <Button type="button" size="sm" variant="outline" onClick={onClose}>
                <T>ביטול</T>
              </Button>
              {activeTab === "room" ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={!hostEnvironmentId || (!targetThreadId && !targetDraftId)}
                  onClick={handleSaveAndClose}
                >
                  <T>שמירת החדר</T>
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  disabled={joining}
                  onClick={() => void handleJoinOrConnectFriend()}
                >
                  {joining ? <T>מתחבר…</T> : <T>התחברות והצטרפות</T>}
                </Button>
              )}
            </DialogFooter>
          </>
        )}
      </DialogPopup>
    </Dialog>
  );
}
