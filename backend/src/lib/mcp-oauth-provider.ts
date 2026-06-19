/**
 * MCP OAuth Provider
 *
 * Implementation of the MCP SDK's OAuthClientProvider interface.
 * Handles OAuth client registration, token storage, and authorization redirection.
 */

import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import type {
  OAuthClientMetadata,
  OAuthTokens,
  OAuthClientInformation,
  OAuthClientInformationFull,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import {
  getAuthForUrl,
  updateTokens,
  updateClientInfo,
  updateCodeVerifier,
  updateOAuthState,
  clearAllCredentials,
  clearClientInfo,
  clearTokens,
  type StoredTokens,
  type StoredClientInfo,
} from "./mcp-oauth-storage.js";

export interface McpOAuthConfig {
  grantType?: "authorization_code" | "client_credentials";
  clientId?: string;
  clientSecret?: string;
  scope?: string;
  redirectUri?: string;
  clientName?: string;
  clientUri?: string;
}

export interface McpOAuthCallbacks {
  onRedirect: (url: URL) => void | Promise<void>;
}

export class McpOAuthProvider implements OAuthClientProvider {
  private readonly redirectUrlSnapshot: string | undefined;

  constructor(
    private serverName: string,
    private serverUrl: string,
    private config: McpOAuthConfig,
    private callbacks: McpOAuthCallbacks,
  ) {
    this.redirectUrlSnapshot = config.grantType === "client_credentials"
      ? undefined
      : config.redirectUri ?? `http://localhost:${getOAuthCallbackPort()}${getOAuthCallbackPath()}`;
  }

  private get usesClientCredentials(): boolean {
    return this.config.grantType === "client_credentials";
  }

  get redirectUrl(): string | undefined {
    return this.redirectUrlSnapshot;
  }

  get clientMetadata(): OAuthClientMetadata {
    if (this.usesClientCredentials) {
      return {
        client_name: this.config.clientName ?? "PI WebUI Agent",
        client_uri: this.config.clientUri ?? "https://example.com",
        redirect_uris: [],
        grant_types: ["client_credentials"],
        token_endpoint_auth_method: this.config.clientSecret ? "client_secret_post" : "none",
      };
    }

    const redirectUrl = this.redirectUrl;
    if (!redirectUrl) {
      throw new Error("redirectUrl is required for authorization_code flow");
    }

    return {
      redirect_uris: [redirectUrl],
      client_name: this.config.clientName ?? "PI WebUI Agent",
      client_uri: this.config.clientUri ?? "https://example.com",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: this.config.clientSecret ? "client_secret_post" : "none",
    };
  }

  async clientInformation(): Promise<OAuthClientInformation | undefined> {
    if (this.config.clientId) {
      return { client_id: this.config.clientId, client_secret: this.config.clientSecret };
    }
    const entry = getAuthForUrl(this.serverName, this.serverUrl);
    if (entry?.clientInfo) {
      if (entry.clientInfo.clientSecretExpiresAt && entry.clientInfo.clientSecretExpiresAt < Date.now() / 1000) {
        return undefined;
      }
      return { client_id: entry.clientInfo.clientId, client_secret: entry.clientInfo.clientSecret };
    }
    return undefined;
  }

  async saveClientInformation(info: OAuthClientInformationFull): Promise<void> {
    const redirectUris = info.redirect_uris ?? (this.redirectUrl ? [this.redirectUrl] : undefined);
    const clientInfo: StoredClientInfo = {
      clientId: info.client_id,
      clientSecret: info.client_secret,
      clientIdIssuedAt: info.client_id_issued_at,
      clientSecretExpiresAt: info.client_secret_expires_at,
      redirectUris,
    };
    updateClientInfo(this.serverName, clientInfo, this.serverUrl);
  }

  async tokens(): Promise<OAuthTokens | undefined> {
    const entry = getAuthForUrl(this.serverName, this.serverUrl);
    if (!entry?.tokens) return undefined;
    return {
      access_token: entry.tokens.accessToken,
      token_type: "Bearer",
      refresh_token: entry.tokens.refreshToken,
      expires_in: entry.tokens.expiresAt
        ? Math.max(0, Math.floor(entry.tokens.expiresAt - Date.now() / 1000))
        : undefined,
      scope: entry.tokens.scope,
    };
  }

  async saveTokens(tokens: OAuthTokens): Promise<void> {
    const storedTokens: StoredTokens = {
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiresAt: tokens.expires_in ? Date.now() / 1000 + tokens.expires_in : undefined,
      scope: tokens.scope,
    };
    updateTokens(this.serverName, storedTokens, this.serverUrl);
  }

  async redirectToAuthorization(authorizationUrl: URL): Promise<void> {
    if (this.usesClientCredentials) {
      throw new Error("redirectToAuthorization is not used for client_credentials flow");
    }
    const entry = getAuthForUrl(this.serverName, this.serverUrl);
    if (!entry?.oauthState) {
      throw new UnauthorizedError(`Re-authentication required for MCP server: ${this.serverName}`);
    }
    await this.callbacks.onRedirect(authorizationUrl);
  }

  async saveCodeVerifier(codeVerifier: string): Promise<void> {
    updateCodeVerifier(this.serverName, codeVerifier, this.serverUrl);
  }

  async codeVerifier(): Promise<string> {
    if (this.usesClientCredentials) {
      throw new Error("codeVerifier is not used for client_credentials flow");
    }
    const entry = getAuthForUrl(this.serverName, this.serverUrl);
    if (!entry?.codeVerifier) {
      throw new Error(`No code verifier saved for MCP server: ${this.serverName}`);
    }
    return entry.codeVerifier;
  }

  async saveState(state: string): Promise<void> {
    updateOAuthState(this.serverName, state, this.serverUrl);
  }

  async state(): Promise<string> {
    if (this.usesClientCredentials) {
      throw new Error("state is not used for client_credentials flow");
    }
    const entry = getAuthForUrl(this.serverName, this.serverUrl);
    if (!entry?.oauthState) {
      throw new UnauthorizedError(`Re-authentication required for MCP server: ${this.serverName}`);
    }
    return entry.oauthState;
  }

  async invalidateCredentials(type: "all" | "client" | "tokens"): Promise<void> {
    switch (type) {
      case "all": clearAllCredentials(this.serverName); break;
      case "client": clearClientInfo(this.serverName); break;
      case "tokens": clearTokens(this.serverName); break;
    }
  }

  prepareTokenRequest(scope?: string): URLSearchParams | undefined {
    if (!this.usesClientCredentials) return undefined;
    const params = new URLSearchParams({ grant_type: "client_credentials" });
    const requestedScope = scope ?? this.config.scope;
    if (requestedScope) params.set("scope", requestedScope);
    return params;
  }
}

// ---------------------------------------------------------------------------
// Callback server configuration (shared with mcp-oauth-callback.ts)
// ---------------------------------------------------------------------------

const DEFAULT_OAUTH_CALLBACK_PORT = 19876;
const DEFAULT_OAUTH_CALLBACK_PATH = "/oauth/callback";

let oauthCallbackPort = DEFAULT_OAUTH_CALLBACK_PORT;
let oauthCallbackPath = DEFAULT_OAUTH_CALLBACK_PATH;

export function getOAuthCallbackPort(): number {
  return oauthCallbackPort;
}

export function setOAuthCallbackPort(port: number): void {
  oauthCallbackPort = port;
}

export function getOAuthCallbackPath(): string {
  return oauthCallbackPath;
}

export function setOAuthCallbackPath(path: string): void {
  oauthCallbackPath = path.startsWith("/") ? path : `/${path}`;
}

export { DEFAULT_OAUTH_CALLBACK_PORT, DEFAULT_OAUTH_CALLBACK_PATH };
