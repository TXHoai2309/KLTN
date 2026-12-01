import { describe, expect, it, vi } from "vitest";

import { isCultureMediaUsable, uploadCultureImage, CULTURE_IMAGE_FOLDER } from "./culture-image";
import { interleaveBlocks as interleaveForTest } from "@/components/culture-content";

const sha40 = "a".repeat(40);
/** Real authorization dependencies with an Admin session (no module mocks, so the test is order-independent). */
const adminDeps = {
  resolveSession: async () => ({ user: { id: "admin-1" } }),
  database: { user: { findUnique: async () => ({ id: "admin-1", role: "ADMIN", status: "ACTIVE" }) } },
} as never;
const ours = `https://res.cloudinary.com/demo-cloud/image/upload/v17/${CULTURE_IMAGE_FOLDER}/${sha40}.jpg`;

describe("culture image rule (owner 2026-12-01: same as destinations)", () => {
  it("shows an Admin upload from our culture folder unless rights were rejected", () => {
    expect(isCultureMediaUsable({ url: ours, websiteRights: "UNKNOWN" })).toBe(true);
    expect(isCultureMediaUsable({ url: ours, websiteRights: "REJECTED" })).toBe(false);
  });

  it("needs approved rights for a pasted third-party URL", () => {
    expect(isCultureMediaUsable({ url: "https://example.org/photo.jpg", websiteRights: "UNKNOWN" })).toBe(false);
    expect(isCultureMediaUsable({ url: "https://example.org/photo.jpg", websiteRights: "APPROVED" })).toBe(true);
    expect(isCultureMediaUsable({ url: "https://res.cloudinary.com/x/image/upload/v1/other/abc.jpg", websiteRights: "UNKNOWN" })).toBe(false);
  });
});

describe("uploadCultureImage", () => {
  it("refuses a visitor without an Admin session", async () => {
    const provider = { cloud: "demo-cloud", inspect: vi.fn(), folderMode: vi.fn(), find: vi.fn(), upload: vi.fn() };
    const visitor = { resolveSession: async () => null, database: { user: { findUnique: async () => null } } } as never;
    await expect(uploadCultureImage(new Headers(), Buffer.from("x"), visitor, provider as never)).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    expect(provider.upload).not.toHaveBeenCalled();
  });

  const asset = (publicId: string) => ({
    asset_id: "a1", public_id: publicId, secure_url: `https://res.cloudinary.com/demo-cloud/image/upload/v3/${publicId}.png`,
    resource_type: "image", type: "upload", format: "png", bytes: 10, width: 1600, height: 900, version: 3,
  });

  it("stores the file under its hash in the culture folder and returns the public URL", async () => {
    const upload = vi.fn(async (intent: { publicId: string }) => asset(intent.publicId));
    const provider = { cloud: "demo-cloud", inspect: vi.fn(async () => "png"), folderMode: vi.fn(async () => "dynamic" as const), find: vi.fn(async () => null), upload };
    const result = await uploadCultureImage(new Headers(), Buffer.from("image-bytes"), adminDeps, provider as never);
    const intent = upload.mock.calls[0]![0];
    expect(intent.publicId).toMatch(new RegExp(`^${CULTURE_IMAGE_FOLDER}/[a-f0-9]{40}$`));
    expect(result).toEqual({ url: asset(intent.publicId).secure_url, width: 1600, height: 900 });
  });

  it("reuses the existing asset when the same file is uploaded again", async () => {
    const existing = asset(`${CULTURE_IMAGE_FOLDER}/${"b".repeat(40)}`);
    const upload = vi.fn();
    const provider = { cloud: "demo-cloud", inspect: vi.fn(async () => "png"), folderMode: vi.fn(async () => "fixed" as const), find: vi.fn(async () => existing), upload };
    const result = await uploadCultureImage(new Headers(), Buffer.from("same"), adminDeps, provider as never);
    expect(upload).not.toHaveBeenCalled();
    expect(result.url).toBe(existing.secure_url);
  });
});

describe("images between paragraphs", () => {
  it("spreads extra blocks evenly and never before the first block", () => {
    expect(interleaveForTest(["p1", "p2", "p3", "p4"], ["img1"])).toEqual(["p1", "p2", "img1", "p3", "p4"]);
    expect(interleaveForTest(["p1", "p2", "p3"], ["img1", "img2"])).toEqual(["p1", "img1", "p2", "img2", "p3"]);
    expect(interleaveForTest([], ["img1"])).toEqual(["img1"]);
  });
});
