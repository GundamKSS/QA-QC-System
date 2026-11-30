"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";

type LocalScreen = { path: string; content: ReactNode };
const OpenLocalScreen = createContext<((screen: LocalScreen) => void) | null>(null);

export function useOpenLocalScreen() {
  return useContext(OpenLocalScreen);
}

// A new offline inspection has no server page to navigate to yet. Keep the
// signed-in shell mounted and support the browser Back button until reconnect.
export function OfflineRunnerHost({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [screen, setScreen] = useState<LocalScreen | null>(null);
  function open(next: LocalScreen) {
    window.history.pushState(null, "", next.path);
    setScreen(next);
  }
  return (
    <OpenLocalScreen.Provider value={open}>
      {screen?.path === path ? screen.content : children}
    </OpenLocalScreen.Provider>
  );
}
