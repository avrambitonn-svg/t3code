import { providerAccentForegroundColor } from "@t3tools/client-runtime/state/provider-instance-display";
import type { CSSProperties } from "react";

import { cn } from "~/lib/utils";
import type { RoomAgentOwner } from "../../sharedRooms/sharedRoomIdentity";

function ownerVars(color: string): CSSProperties {
  return {
    "--owner-color": color,
    "--owner-fg": providerAccentForegroundColor(color),
  } as CSSProperties;
}

/**
 * Identifies whose agent an entry belongs to: a colored circle with the first letter of the
 * member's username, optionally paired with the member's full username in a tinted pill.
 */
export function AgentOwnerBadge({
  owner,
  mode = "pill",
  size = "sm",
}: {
  readonly owner: Pick<RoomAgentOwner, "username" | "initial" | "color">;
  readonly mode?: "pill" | "initial";
  readonly size?: "xs" | "sm";
}) {
  if (mode === "initial") {
    return (
      <span
        data-agent-owner-badge="initial"
        title={owner.username}
        style={ownerVars(owner.color)}
        className={cn(
          "inline-flex shrink-0 items-center justify-center rounded-full bg-(--owner-color) font-bold leading-none text-(--owner-fg) shadow-xs",
          size === "xs" ? "size-3.5 text-4xs" : "size-4 text-3xs",
        )}
      >
        {owner.initial}
      </span>
    );
  }

  return (
    <span
      data-agent-owner-badge="pill"
      title={owner.username}
      style={ownerVars(owner.color)}
      className={cn(
        "inline-flex max-w-28 shrink-0 items-center gap-1 rounded-full border border-(--owner-color)/45 bg-(--owner-color)/14 pe-1.5 ps-0.5 font-medium leading-none text-foreground",
        size === "xs" ? "h-4 text-3xs" : "h-4.5 text-2xs",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "inline-flex shrink-0 items-center justify-center rounded-full bg-(--owner-color) font-bold leading-none text-(--owner-fg)",
          size === "xs" ? "size-3 text-5xs" : "size-3.5 text-4xs",
        )}
      >
        {owner.initial}
      </span>
      <span className="min-w-0 truncate">{owner.username}</span>
    </span>
  );
}

/** Corner initial badge placed directly on an agent's icon or avatar tile. */
export function AgentOwnerCornerBadge({
  owner,
  size = "sm",
}: {
  readonly owner: Pick<RoomAgentOwner, "username" | "initial" | "color">;
  readonly size?: "xs" | "sm" | "md";
}) {
  return (
    <span
      aria-hidden="true"
      data-agent-owner-corner
      title={owner.username}
      style={ownerVars(owner.color)}
      className={cn(
        "pointer-events-none absolute z-20 flex items-center justify-center rounded-full border border-background bg-(--owner-color) font-bold leading-none text-(--owner-fg) shadow-xs",
        size === "xs"
          ? "-end-1 -bottom-1 size-3 text-5xs"
          : size === "sm"
            ? "-end-1 -bottom-1 size-3.5 text-4xs"
            : "-end-1.5 -bottom-1.5 size-4 text-3xs",
      )}
    >
      {owner.initial}
    </span>
  );
}

/** Overlapping colored initial circles representing the members connected to a Shared Room. */
export function SharedRoomMemberStack({
  members,
  size = "sm",
}: {
  readonly members: ReadonlyArray<{
    readonly key: string;
    readonly username: string;
    readonly initial: string;
    readonly color: string;
  }>;
  readonly size?: "xs" | "sm";
}) {
  return (
    <span data-shared-room-members className="inline-flex shrink-0 items-center -space-x-1">
      {members.slice(0, 4).map((member) => (
        <span
          key={member.key}
          title={member.username}
          style={ownerVars(member.color)}
          className={cn(
            "inline-flex shrink-0 items-center justify-center rounded-full bg-(--owner-color) font-bold leading-none text-(--owner-fg) ring-2 ring-background",
            size === "xs" ? "size-3.5 text-5xs" : "size-4.5 text-3xs",
          )}
        >
          {member.initial}
        </span>
      ))}
    </span>
  );
}
