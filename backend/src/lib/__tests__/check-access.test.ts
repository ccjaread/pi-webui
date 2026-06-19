import { describe, it, expect } from "vitest";
import { checkWorkspaceAccess, checkSessionOwner } from "../check-access.ts";
import type { IDataStore, UserRecord, UserWorkspaceRecord } from "../../db/index.ts";

function mockStore(opts: {
  userWorkspaces?: UserWorkspaceRecord[];
  sessionOwner?: UserRecord | null;
}): IDataStore {
  return {
    getUserWorkspaces: async () => opts.userWorkspaces ?? [],
    getSessionOwner: async () => opts.sessionOwner ?? null,
  } as unknown as IDataStore;
}

const admin = { userId: "admin-1", role: "admin" as const };
const user = { userId: "user-1", role: "user" as const };

describe("checkWorkspaceAccess — admin subject to isolation", () => {
  it("denies admin when not assigned", async () => {
    const store = mockStore({ userWorkspaces: [] });
    expect(await checkWorkspaceAccess(store, admin, "ws-x")).toBe(false);
  });

  it("allows admin when explicitly assigned", async () => {
    const store = mockStore({
      userWorkspaces: [{ user_id: "admin-1", workspace_id: "ws-x", created_at: "" }],
    });
    expect(await checkWorkspaceAccess(store, admin, "ws-x")).toBe(true);
  });

  it("denies admin for a different workspace than assigned", async () => {
    const store = mockStore({
      userWorkspaces: [{ user_id: "admin-1", workspace_id: "ws-x", created_at: "" }],
    });
    expect(await checkWorkspaceAccess(store, admin, "ws-other")).toBe(false);
  });

  it("allows when store is null (single-user mode fallback)", async () => {
    expect(await checkWorkspaceAccess(null, admin, "ws-x")).toBe(true);
  });

  it("allows when user is null (defensive fallback)", async () => {
    const store = mockStore({});
    expect(await checkWorkspaceAccess(store, null, "ws-x")).toBe(true);
  });

  it("denies regular user when not assigned", async () => {
    const store = mockStore({ userWorkspaces: [] });
    expect(await checkWorkspaceAccess(store, user, "ws-x")).toBe(false);
  });

  it("allows regular user when explicitly assigned", async () => {
    const store = mockStore({
      userWorkspaces: [{ user_id: "user-1", workspace_id: "ws-x", created_at: "" }],
    });
    expect(await checkWorkspaceAccess(store, user, "ws-x")).toBe(true);
  });
});

describe("checkSessionOwner — admin subject to isolation", () => {
  it("denies admin when not the owner", async () => {
    const store = mockStore({ sessionOwner: { id: "user-1" } as UserRecord });
    expect(await checkSessionOwner(store, admin, "sess-1")).toBe(false);
  });

  it("allows admin when admin is the owner", async () => {
    const store = mockStore({ sessionOwner: { id: "admin-1" } as UserRecord });
    expect(await checkSessionOwner(store, admin, "sess-1")).toBe(true);
  });

  it("denies when session has no owner row", async () => {
    const store = mockStore({ sessionOwner: null });
    expect(await checkSessionOwner(store, admin, "sess-1")).toBe(false);
  });

  it("allows when store is null (single-user mode fallback)", async () => {
    expect(await checkSessionOwner(null, admin, "sess-1")).toBe(true);
  });

  it("allows when user is null (defensive fallback)", async () => {
    const store = mockStore({});
    expect(await checkSessionOwner(store, null, "sess-1")).toBe(true);
  });

  it("denies regular user when not the owner", async () => {
    const store = mockStore({ sessionOwner: { id: "admin-1" } as UserRecord });
    expect(await checkSessionOwner(store, user, "sess-1")).toBe(false);
  });
});
