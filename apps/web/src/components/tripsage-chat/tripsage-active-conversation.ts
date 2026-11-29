/**
 * Remembers which conversation is open in this tab, so leaving `/assistant` and coming back
 * (browser Back or the header link, which carries no `conversationId`) reopens it.
 * Only the id is kept, per identity; the transcript is always re-read from the server.
 */
type ActiveConversationStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const storageKey = (identity: string) => `tripsage:active-conversation:${identity}`;

// Reading `window.sessionStorage` itself throws when the browser blocks storage.
function tabStorage(): ActiveConversationStorage | undefined {
  try { return typeof window === "undefined" ? undefined : window.sessionStorage; } catch { return undefined; }
}

export function rememberActiveConversation(identity: string | undefined, id: string | null, storage = tabStorage()): void {
  if (!identity || !storage) return;
  try {
    if (id) storage.setItem(storageKey(identity), id);
    else storage.removeItem(storageKey(identity));
  } catch { /* Remembering is best effort. */ }
}

/** A link with its own parameters (a conversation, a destination, a planning intent) wins over the remembered id. */
export function conversationToOpen(
  identity: string | undefined,
  urlConversationId: string | undefined,
  search: string,
  storage = tabStorage(),
): string | null {
  if (urlConversationId) return urlConversationId;
  if (!identity || !storage || new URLSearchParams(search).size > 0) return null;
  try { return storage.getItem(storageKey(identity)); } catch { return null; }
}
