import { getGlobalStore } from "./db/index.js";
import type { IDataStore } from "./db/index.js";

type UserLike = { userId: string; role: string } | null | undefined;

export async function checkWorkspaceAccess(
  store: IDataStore | null,
  user: UserLike,
  workspaceId: string,
): Promise<boolean> {
  if (!store || !user) return true;
  const userWss = await store.getUserWorkspaces(user.userId);
  return userWss.some(w => w.workspace_id === workspaceId);
}

export async function checkSessionOwner(
  store: IDataStore | null,
  user: UserLike,
  sessionId: string,
): Promise<boolean> {
  if (!store || !user) return true;
  const owner = await store.getSessionOwner(sessionId);
  return owner !== null && owner.id === user.userId;
}

export function getStoreAndUser(request: { user: UserLike }): { store: IDataStore | null; user: UserLike } {
  return { store: getGlobalStore(), user: request.user };
}
