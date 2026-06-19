let _globalStore: IDataStore | null = null;

export function setGlobalStore(store: IDataStore): void { _globalStore = store; }
export function getGlobalStore(): IDataStore | null { return _globalStore; }

export interface UserRecord {
  id: string;
  username: string;
  password_hash: string;
  role: "admin" | "user";
  created_at: string;
  updated_at: string;
  is_active: number;
  expires_at: string | null;
}

export interface NewUser {
  username: string;
  password: string;
  role: "admin" | "user";
  expires_at?: string | null;
}

export interface UserPreference {
  user_id: string;
  key: string;
  value: string;
}

export interface UserWorkspaceRecord {
  user_id: string;
  workspace_id: string;
  created_at: string;
}

export interface UserSessionRecord {
  user_id: string;
  session_id: string;
  workspace_id: string;
  created_at: string;
}

export interface InvitationCodeRecord {
  id: string;
  code: string;
  expires_at: string | null;
  max_uses: number;
  used_count: number;
  created_at: string;
  created_by: string;
}

export interface NewInvitationCode {
  code: string;
  expires_at: string | null;
  max_uses: number;
  created_by: string;
}

export interface WorkspaceRecord {
  workspace_id: string;
  display_name: string;
  metadata: string | null;
  created_at: string;
  updated_at: string;
}

export interface WorkspaceListOptions {
  search?: string;
  limit?: number;
  offset?: number;
  userId?: string;
}

export interface IDataStore {
  close(): void;

  // User management
  getUserByUsername(username: string): Promise<UserRecord | null>;
  getUserById(id: string): Promise<UserRecord | null>;
  createUser(user: NewUser): Promise<UserRecord>;
  updateUser(id: string, updates: Partial<Pick<UserRecord, "username" | "role" | "password_hash" | "is_active" | "expires_at">>): Promise<UserRecord>;
  listUsers(search?: string, limit?: number, offset?: number): Promise<UserRecord[]>;
  countUsers(search?: string): Promise<number>;
  countAdminUsers(): Promise<number>;
  deleteUser(id: string): Promise<void>;

  // User preferences
  getUserPreference(userId: string, key: string): Promise<string | null>;
  setUserPreference(userId: string, key: string, value: string): Promise<void>;
  getAllUserPreferences(userId: string): Promise<UserPreference[]>;

  // User-workspace mapping
  addWorkspaceToUser(userId: string, workspaceId: string): Promise<void>;
  removeWorkspaceFromUser(userId: string, workspaceId: string): Promise<void>;
  getUserWorkspaces(userId: string): Promise<UserWorkspaceRecord[]>;
  getWorkspaceMembers(workspaceId: string): Promise<UserWorkspaceRecord[]>;

  // User-session mapping
  assignSessionToUser(userId: string, sessionId: string, workspaceId: string): Promise<void>;
  getUserSessions(userId: string): Promise<UserSessionRecord[]>;
  getSessionOwner(sessionId: string): Promise<UserRecord | null>;
  deleteSession(sessionId: string): Promise<void>;

  // Invitation codes
  createInvitationCode(inv: NewInvitationCode): Promise<InvitationCodeRecord>;
  batchCreateInvitationCodes(count: number, expires_at: string | null, max_uses: number, created_by: string): Promise<InvitationCodeRecord[]>;
  getInvitationCodeByCode(code: string): Promise<InvitationCodeRecord | null>;
  validateAndUseInvitationCode(code: string): Promise<InvitationCodeRecord>;
  listInvitationCodes(search?: string, limit?: number, offset?: number): Promise<InvitationCodeRecord[]>;
  countInvitationCodes(search?: string): Promise<number>;
  deleteInvitationCode(id: string): Promise<void>;

  // Workspace registry
  createWorkspaceRecord(workspaceId: string, displayName: string, metadata?: Record<string, unknown>): Promise<WorkspaceRecord>;
  getWorkspaceRecordById(workspaceId: string): Promise<WorkspaceRecord | null>;
  listWorkspaceRecords(options?: WorkspaceListOptions): Promise<{ items: WorkspaceRecord[]; total: number }>;
  updateWorkspaceRecord(workspaceId: string, updates: { displayName?: string; metadata?: Record<string, unknown> | null }): Promise<WorkspaceRecord | null>;
  deleteWorkspaceRecord(workspaceId: string): Promise<boolean>;
  workspaceRecordCount(): Promise<number>;
  importWorkspaceRecords(records: Array<{ workspaceId: string; displayName: string; metadata?: Record<string, unknown>; createdAt: string; updatedAt: string }>): Promise<void>;
  getWorkspaceIdByPath(cwd: string): Promise<string | null>;
}
