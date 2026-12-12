import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ShapesIcon, XIcon } from "lucide-react";
import { useState } from "react";

import {
  type LibraryArtifact,
  useArtifactLibraryStore,
} from "../../artifacts/artifactLibraryStore";
import { useArtifactStore } from "../../artifacts/artifactStore";
import { useRightPanelStore } from "../../rightPanelStore";
import { buildThreadRouteParams } from "../../threadRoutes";
import { ARTIFACT_KIND_ICON, ArtifactKindLabel } from "../artifacts/ArtifactCard";
import { RelativeTime } from "../RelativeTime";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SidebarMenuButton } from "../ui/sidebar";

/** The library row of the sidebar: every artifact the agents wrote, from any chat. */
export function SidebarArtifactLibrary() {
  const gt = useGT();
  const navigate = useNavigate();
  const items = useArtifactLibraryStore((state) => state.items);
  const forget = useArtifactLibraryStore((state) => state.forget);
  const [open, setOpen] = useState(false);

  const openArtifact = (item: LibraryArtifact) => {
    const threadRef = scopeThreadRef(item.environmentId, item.threadId);
    useArtifactStore.getState().select(scopedThreadKey(threadRef), {
      kind: item.kind,
      title: item.title,
      code: item.code,
      language: item.language,
      ...(item.origin ? { origin: item.origin } : {}),
    });
    useRightPanelStore.getState().open(threadRef, "artifact");
    setOpen(false);
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(threadRef) });
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<SidebarMenuButton type="button" aria-label={gt`Artifacts library`} />}
      >
        <ShapesIcon />
        <span className="min-w-0 flex-1 truncate text-start">
          {gt({ context: "sidebar link to the library of artifacts" })`Artifacts`}
        </span>
        {items.length > 0 ? (
          <span className="shrink-0 text-2xs text-sidebar-muted-foreground tabular-nums">
            {items.length}
          </span>
        ) : null}
      </PopoverTrigger>
      <PopoverPopup side="right" align="start" width="md" padding="none" aria-label={gt`Artifacts`}>
        <div data-artifact-library className="flex max-h-[min(34rem,75vh)] flex-col">
          <div className="border-b border-border px-4 pt-3.5 pb-3">
            <div className="text-sm font-medium">
              <T>Artifacts</T>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              <T>Pages, images and components your agents built, from every chat.</T>
            </p>
          </div>
          {items.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-muted-foreground">
              <T>Nothing here yet. Ask an agent to build a page, a chart or a component.</T>
            </p>
          ) : (
            <ul className="min-h-0 flex-1 overflow-y-auto p-1.5">
              {items.map((item) => {
                const Icon = ARTIFACT_KIND_ICON[item.kind];
                const title = item.title;
                return (
                  <li key={item.id} className="group/library-item relative">
                    <button
                      type="button"
                      onClick={() => openArtifact(item)}
                      className="flex w-full items-center gap-2.5 rounded-md py-2 ps-2 pe-8 text-start outline-none hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-muted/50 text-muted-foreground">
                        <Icon className="size-4" strokeWidth={1.6} />
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col leading-tight">
                        <span className="truncate text-sm font-medium">{item.title}</span>
                        <span className="truncate text-xs text-muted-foreground">
                          <ArtifactKindLabel kind={item.kind} />
                          {" · "}
                          <RelativeTime timestamp={new Date(item.seenAt).toISOString()} />
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={gt`Remove ${{ title }} from the library`}
                      onClick={() => forget(item.id)}
                      className="absolute end-1.5 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground opacity-0 outline-none hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring group-hover/library-item:opacity-100"
                    >
                      <XIcon className="size-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
