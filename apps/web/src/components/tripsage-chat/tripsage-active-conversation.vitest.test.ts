import { describe, expect, it } from "vitest";
import { conversationToOpen, rememberActiveConversation } from "./tripsage-active-conversation";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

describe("active conversation memory", () => {
  it("reopens the remembered conversation on a bare /assistant visit", () => {
    const storage = memoryStorage();
    rememberActiveConversation("USER:a", "c1", storage);
    expect(conversationToOpen("USER:a", undefined, "", storage)).toBe("c1");
  });

  it("lets the URL win and never overrides a link that carries parameters", () => {
    const storage = memoryStorage();
    rememberActiveConversation("USER:a", "c1", storage);
    expect(conversationToOpen("USER:a", "c2", "?conversationId=c2", storage)).toBe("c2");
    expect(conversationToOpen("USER:a", undefined, "?destinationId=d1", storage)).toBeNull();
  });

  it("forgets after a new chat and does not leak across accounts", () => {
    const storage = memoryStorage();
    rememberActiveConversation("USER:a", "c1", storage);
    expect(conversationToOpen("USER:b", undefined, "", storage)).toBeNull();
    rememberActiveConversation("USER:a", null, storage);
    expect(conversationToOpen("USER:a", undefined, "", storage)).toBeNull();
  });

  it("ignores a storage that throws", () => {
    const blocked = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => { throw new Error("blocked"); } };
    expect(() => rememberActiveConversation("USER:a", "c1", blocked)).not.toThrow();
    expect(conversationToOpen("USER:a", undefined, "", blocked)).toBeNull();
  });
});
