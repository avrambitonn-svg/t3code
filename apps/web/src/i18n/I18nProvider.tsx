import { GTProvider } from "gt-react";
import { useEffect, useSyncExternalStore, type ReactNode } from "react";

import { getFormattingLocale, getI18nSnapshot, subscribeI18n } from "./runtime";

export function useFormattingLocale(): string | undefined {
  return useSyncExternalStore(subscribeI18n, getFormattingLocale);
}

export function I18nProvider({ children }: { readonly children: ReactNode }) {
  const { locale } = useSyncExternalStore(subscribeI18n, getI18nSnapshot);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- GT mirrors the document for right-to-left languages, but the panels, the sidebar and the window controls are laid out left to right only; this keeps the layout while the text is translated
  useEffect(() => {
    const root = document.documentElement;
    const keepLeftToRight = () => {
      if (root.dir !== "ltr") root.dir = "ltr";
    };
    keepLeftToRight();
    // GT sets the direction again whenever its own provider mounts or the locale changes.
    const observer = new MutationObserver(keepLeftToRight);
    observer.observe(root, { attributes: true, attributeFilter: ["dir"] });
    return () => observer.disconnect();
  }, []);
  // GT loads each catalog itself; the runtime has it cached before it names the locale here.
  return <GTProvider locale={locale}>{children}</GTProvider>;
}
