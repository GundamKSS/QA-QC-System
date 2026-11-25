/** Device-local read receipts contain notification IDs only, scoped to the signed-in account. */
export function notificationReadKey(userId: string): string {
  return `qcheck:notification-reads:v1:${encodeURIComponent(userId)}`;
}

/** Tab-session announced IDs prevent repeated floating toast popups on page refresh. */
export function notificationAnnouncedKey(userId: string): string {
  return `qcheck:notification-announced:v1:${encodeURIComponent(userId)}`;
}

export function isAlertsPath(pathname: string | null | undefined): boolean {
  return pathname === "/alerts" || Boolean(pathname?.startsWith("/alerts/"));
}

export function parseReadIds(raw: string | null): Set<string> {
  if (!raw) return new Set();
  try {
    const value: unknown = JSON.parse(raw);
    return new Set(Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

/** Drop receipts for work that is no longer actionable, so a later assignment can alert again. */
export function activeReadIds(readIds: ReadonlySet<string>, items: readonly { id: string }[]): Set<string> {
  return new Set(items.filter((item) => readIds.has(item.id)).map((item) => item.id));
}

/**
 * Computes the next set of announced notification IDs for the current tab session.
 * When visible, all active items are recorded (and completed/inactive ones pruned).
 * When hidden, only inactive IDs are pruned so newly arrived items can alert once visible.
 */
export function nextAnnouncedIds(
  prevAnnounced: ReadonlySet<string>,
  items: readonly { id: string }[],
  visible: boolean,
): Set<string> {
  if (visible) {
    return new Set(items.map((item) => item.id));
  }
  return activeReadIds(prevAnnounced, items);
}
