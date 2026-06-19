import { describe, it, expect, vi, beforeEach } from "vitest";

let mockStore: unknown = null;

vi.mock("../db/index.js", () => ({
  getGlobalStore: () => mockStore,
}));

// Must import AFTER the mock is set up
import { requireAdmin } from "../require-admin.js";
import type { FastifyRequest, FastifyReply } from "fastify";

function fakeReqReply(user: { userId: string; role: "admin" | "user" } | undefined) {
  const code = vi.fn((_: number) => reply);
  const send = vi.fn((_: unknown) => reply);
  const reply = { code, sent: false, send } as unknown as FastifyReply;
  const request = { user } as unknown as FastifyRequest;
  return { request, reply, code, send };
}

describe("requireAdmin", () => {
  beforeEach(() => { mockStore = null; });

  it("no-op in single-user mode (no dataStore)", async () => {
    mockStore = null;
    const { request, reply, code } = fakeReqReply(undefined);
    await requireAdmin(request, reply);
    expect(code).not.toHaveBeenCalled();
  });

  it("401 in multi-user mode when user is missing", async () => {
    mockStore = {};
    const { request, reply, code } = fakeReqReply(undefined);
    await requireAdmin(request, reply);
    expect(code).toHaveBeenCalledWith(401);
  });

  it("403 in multi-user mode when user is regular", async () => {
    mockStore = {};
    const { request, reply, code } = fakeReqReply({ userId: "u1", role: "user" });
    await requireAdmin(request, reply);
    expect(code).toHaveBeenCalledWith(403);
  });

  it("passes through in multi-user mode when user is admin", async () => {
    mockStore = {};
    const { request, reply, code } = fakeReqReply({ userId: "a1", role: "admin" });
    await requireAdmin(request, reply);
    expect(code).not.toHaveBeenCalled();
  });
});
