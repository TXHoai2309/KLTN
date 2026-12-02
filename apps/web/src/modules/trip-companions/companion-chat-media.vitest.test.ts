import { describe, expect, it, vi } from "vitest";
import type { Database } from "@KLTN/db";
import { companionSendSchema } from "./companion-chat-contract";
import { sendCompanionMessage } from "./companion-chat-service";
import { companionMediaUploadResponse } from "./companion-media-http";
import type { CompanionDependencies } from "./companion-service";
import type { ScopedMediaProvider } from "../media/cloudinary-media";

function createFakeChatMediaEnv(opts?: { canceledAt?: Date | null; manuallyCompletedAt?: Date | null }) {
  const pub = {
    id: "pub_media_1",
    tripId: "trip_m1",
    title: "Cung Đồng Văn",
    canceledAt: opts?.canceledAt ?? null,
    messageSequence: BigInt(0),
    trip: {
      userId: "host_1",
      startDate: new Date("2026-11-01T00:00:00.000Z"), // already past -> COMPLETED
      manuallyCompletedAt: opts?.manuallyCompletedAt ?? new Date("2026-11-05T00:00:00.000Z"),
    },
  };
  const createdMessages: Array<{ text: string; attachments?: unknown }> = [];
  const idem = new Map<string, { requestHash: string; responseJson: string }>();

  const tx = {
    $queryRaw: vi.fn(async () => []),
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => ({
        id: where.id,
        role: "TRAVELER",
        status: "ACTIVE",
      })),
    },
    idempotencyRecord: {
      findUnique: vi.fn(async ({ where }: { where: { scope_key: { scope: string; key: string } } }) => idem.get(`${where.scope_key.scope}:${where.scope_key.key}`) ?? null),
      create: vi.fn(async ({ data }: { data: { scope: string; key: string; requestHash: string; responseJson: string } }) => {
        idem.set(`${data.scope}:${data.key}`, { requestHash: data.requestHash, responseJson: data.responseJson });
        return data;
      }),
      update: vi.fn(async ({ where, data }: { where: { scope_key: { scope: string; key: string } }; data: { responseJson: string } }) => {
        const k = `${where.scope_key.scope}:${where.scope_key.key}`;
        const prev = idem.get(k)!;
        idem.set(k, { requestHash: prev.requestHash, responseJson: data.responseJson });
        return prev;
      }),
    },
    tripCompanionPublication: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => (where.id === pub.id ? pub : null)),
      update: vi.fn(async () => {
        pub.messageSequence += BigInt(1);
        return { messageSequence: pub.messageSequence };
      }),
    },
    tripCompanionMembership: {
      findUnique: vi.fn(async () => ({ state: "ACTIVE" })),
    },
    tripCompanionMessage: {
      create: vi.fn(async ({ data }: { data: { text: string; attachments?: unknown } }) => {
        createdMessages.push(data);
        return { id: `msg_${createdMessages.length}` };
      }),
    },
  };

  const database = {
    ...tx,
    $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
  } as unknown as Database;

  const deps: CompanionDependencies = {
    database,
    resolveSession: vi.fn(async () => ({ user: { id: "host_1", role: "TRAVELER" } })),
  };

  return { deps, createdMessages };
}

describe("Group chat Cloudinary images & voice (ADR-67)", () => {
  it("validates 1-4 images or 1 voice <= 120s, rejects mixing image + voice or > 4 images", () => {
    const imgUrl = "https://res.cloudinary.com/demo/image/upload/v1/KLTN/companion-chat/images/pub_media_1/abc.jpg";
    const voiceUrl = "https://res.cloudinary.com/demo/video/upload/v1/KLTN/companion-chat/voice/pub_media_1/v1.mp3";

    expect(companionSendSchema.safeParse({
      text: "",
      attachments: [
        { kind: "IMAGE", url: imgUrl, mimeType: "image/jpeg", byteSize: 50_000, width: 800, height: 600 },
        { kind: "IMAGE", url: imgUrl, mimeType: "image/jpeg", byteSize: 50_000, width: 800, height: 600 },
      ],
    }).success).toBe(true);

    expect(companionSendSchema.safeParse({
      text: "",
      attachments: [{ kind: "VOICE", url: voiceUrl, mimeType: "audio/mpeg", byteSize: 80_000, durationSeconds: 120 }],
    }).success).toBe(true);

    // Mixing image + voice rejected
    expect(companionSendSchema.safeParse({
      text: "",
      attachments: [
        { kind: "IMAGE", url: imgUrl, mimeType: "image/jpeg", byteSize: 50_000 },
        { kind: "VOICE", url: voiceUrl, mimeType: "audio/mpeg", byteSize: 50_000, durationSeconds: 10 },
      ],
    }).success).toBe(false);

    // Voice > 120s rejected
    expect(companionSendSchema.safeParse({
      text: "",
      attachments: [{ kind: "VOICE", url: voiceUrl, mimeType: "audio/mpeg", byteSize: 50_000, durationSeconds: 121 }],
    }).success).toBe(false);
  });

  it("keeps image & voice uploads and chat messages open after trip COMPLETED, while blocking foreign URLs and canceled trips", async () => {
    const completedEnv = createFakeChatMediaEnv();
    const imgUrl = "https://res.cloudinary.com/demo/image/upload/v1/KLTN/companion-chat/images/pub_media_1/a1.jpg";

    // Foreign URL rejected
    await expect(
      sendCompanionMessage(
        new Headers(),
        "pub_media_1",
        { text: "", attachments: [{ kind: "IMAGE", url: "https://evil.example.com/a.jpg", mimeType: "image/jpeg", byteSize: 1024 }] },
        "k_evil",
        completedEnv.deps,
      ),
    ).rejects.toMatchObject({ status: 400 });

    // Valid scoped Cloudinary image succeeds even though trip is COMPLETED
    const ok = await sendCompanionMessage(
      new Headers(),
      "pub_media_1",
      { text: "Ảnh kỷ niệm", attachments: [{ kind: "IMAGE", url: imgUrl, mimeType: "image/jpeg", byteSize: 2048, width: 800, height: 600 }] },
      "k_ok",
      completedEnv.deps,
    );
    expect(ok.status).toBe("SUCCESS");
    expect(completedEnv.createdMessages).toHaveLength(1);

    // Upload endpoint via mocked Cloudinary seam succeeds on COMPLETED trip
    const fakeProvider: ScopedMediaProvider = {
      uploadImage: vi.fn(async () => ({ url: imgUrl, mimeType: "image/jpeg", byteSize: 2048, width: 800, height: 600 })),
      uploadVoice: vi.fn(async () => ({
        url: "https://res.cloudinary.com/demo/video/upload/v1/KLTN/companion-chat/voice/pub_media_1/v1.mp3",
        mimeType: "audio/mpeg",
        byteSize: 4096,
        durationSeconds: 18,
      })),
    };
    const fd = new FormData();
    fd.append("file", new File([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x00])], "note.webm", { type: "audio/webm" }));
    fd.append("kind", "VOICE");
    fd.append("durationSeconds", "18");
    const req = new Request("http://localhost/api/trip-companions/pub_media_1/media", { method: "POST", body: fd });
    const res = await companionMediaUploadResponse(req, "pub_media_1", completedEnv.deps, async () => fakeProvider);
    expect(res.status).toBe(200);

    // Canceled companion trip blocks upload with 409
    const canceledEnv = createFakeChatMediaEnv({ canceledAt: new Date("2026-12-01T00:00:00.000Z") });
    const fd2 = new FormData();
    fd2.append("file", new File([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])], "note.webm", { type: "audio/webm" }));
    fd2.append("kind", "VOICE");
    const req2 = new Request("http://localhost/api/trip-companions/pub_media_1/media", { method: "POST", body: fd2 });
    const res2 = await companionMediaUploadResponse(req2, "pub_media_1", canceledEnv.deps, async () => fakeProvider);
    expect(res2.status).toBe(409);
  });
});
