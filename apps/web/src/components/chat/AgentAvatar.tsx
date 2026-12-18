import type { ProviderDriverKind } from "@t3tools/contracts";
import type { CSSProperties } from "react";

import { cn } from "~/lib/utils";
import type { RoomAgentOwner } from "../../sharedRooms/sharedRoomIdentity";
import { AgentOwnerCornerBadge } from "./AgentOwnerBadge";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { speakerColor } from "./roomProtocol";

export interface AgentAvatarEntry {
  readonly driverKind: ProviderDriverKind;
  readonly displayName: string;
  readonly accentColor?: string | undefined;
  readonly acpRegistryAgentId?: string | undefined;
  readonly acpRegistryIconUrl?: string | undefined;
  readonly owner?: RoomAgentOwner | undefined;
}

const TILE_SIZE = {
  xs: "size-4 rounded-sm",
  sm: "size-5 rounded-md",
  md: "size-7 rounded-lg",
  lg: "size-10 rounded-xl",
} as const;

const ICON_SIZE = {
  xs: "size-2.5",
  sm: "size-3",
  md: "size-4",
  lg: "size-6",
} as const;

/** An agent's face: its provider mark on a tile tinted in the color that agent speaks in. */
export function AgentAvatar({
  entry,
  size = "md",
  bare = false,
  className,
}: {
  readonly entry: AgentAvatarEntry;
  readonly size?: keyof typeof TILE_SIZE;
  /** Without the tile: only the mark, as an icon at the start of a row. */
  readonly bare?: boolean;
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      data-agent-avatar
      data-agent-avatar-size={bare ? "bare" : size}
      data-speaker-driver={entry.driverKind}
      style={
        {
          "--speaker-color": speakerColor(entry.driverKind, entry.accentColor),
        } as CSSProperties
      }
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center",
        bare ? "size-4" : "border border-(--speaker-color)/35 bg-(--speaker-color)/14",
        bare ? null : TILE_SIZE[size],
        className,
      )}
    >
      <ProviderInstanceIcon
        driverKind={entry.driverKind}
        displayName={entry.displayName}
        accentColor={entry.accentColor}
        acpRegistryAgentId={entry.acpRegistryAgentId}
        acpRegistryIconUrl={entry.acpRegistryIconUrl}
        showBadge={false}
        iconClassName={bare ? "size-4" : ICON_SIZE[size]}
      />
      {entry.owner ? (
        <AgentOwnerCornerBadge
          owner={entry.owner}
          size={size === "lg" ? "md" : size === "md" ? "sm" : "xs"}
        />
      ) : null}
    </span>
  );
}
