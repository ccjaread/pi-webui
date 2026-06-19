/**
 * MCP OAuth Flow
 *
 * High-level OAuth flow management using the MCP SDK's built-in auth functions.
 * In a web app context, startAuth returns the authorization URL to the frontend,
 * which opens it in the user's browser. The callback comes back to the backend.
 */

import {
  auth as runSdkAuth,
  UnauthorizedError,
} from "@modelcontextprotocol/sdk/client/auth.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpOAuthProvider, type McpOAuthConfig } from "./mcp-oauth-provider.js";
import {
  ensureCallbackServer,
  waitForCallback,
  cancelPendingCallback,
  stopCallbackServer,
  releaseCallbackServer,
} from "./mcp-oauth-callback.js";
import {
  getAuthForUrl,
  isTokenExpired,
  hasStoredTokens,
  clearAllCredentials,
  clearClientInfo,
  clearTokens,
  clearCodeVerifier,
  updateOAuthState,
  getOAuthState,
  clearOAuthState,
} from "./mcp-oauth-storage.js";
import type { McpServerConfig } from "./mcp-config.js";

export type AuthStatus = "authenticated" | "expired" | "not_authenticated";

const pendingTransports = new Map<string, StreamableHTTPClientTransport>();
const pendingAuthentications = new Map<string, Promise<AuthStatus>>();

function generateState(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function extractOAuthConfig(config: McpServerConfig): McpOAuthConfig {
  const oauth = config.oauth as Record<string, unknown> | undefined;
  if (!oauth) return {};
  const result: McpOAuthConfig = {};
  if (oauth.grantType !== undefined) result.grantType = oauth.grantType as McpOAuthConfig["grantType"];
  if (oauth.clientId !== undefined) result.clientId = oauth.clientId as string;
  if (oauth.clientSecret !== undefined) result.clientSecret = oauth.clientSecret as string;
  if (oauth.scope !== undefined) result.scope = oauth.scope as string;
  if (oauth.redirectUri !== undefined) result.redirectUri = oauth.redirectUri as string;
  if (oauth.clientName !== undefined) result.clientName = oauth.clientName as string;
  if (oauth.clientUri !== undefined) result.clientUri = oauth.clientUri as string;
  return result;
}

export function supportsOAuth(config: McpServerConfig): boolean {
  if (!config.url) return false;
  if (config.auth === false) return false;
  return config.auth === "oauth" || config.auth === undefined;
}

/**
 * Start OAuth flow — returns authorization URL for the frontend to open.
 * After the user authorizes, the callback server receives the code.
 * Call completeAuth() with the code to finish.
 */
export async function startAuth(
  serverName: string,
  serverUrl: string,
  config?: McpServerConfig,
): Promise<{ authorizationUrl: string }> {
  const oauthConfig = config ? extractOAuthConfig(config) : {};

  if (oauthConfig.grantType === "client_credentials") {
    const storedAuth = getAuthForUrl(serverName, serverUrl);
    if (storedAuth?.clientInfo && !storedAuth.tokens && !oauthConfig.clientId) {
      clearClientInfo(serverName);
      clearCodeVerifier(serverName);
      clearOAuthState(serverName);
    }

    const authProvider = new McpOAuthProvider(serverName, serverUrl, oauthConfig, {
      onRedirect: async () => {
        throw new Error("Browser redirect is not used for client_credentials flow");
      },
    });
    const result = await runSdkAuth(authProvider, { serverUrl });
    if (result !== "AUTHORIZED") {
      throw new UnauthorizedError("Failed to authorize");
    }
    return { authorizationUrl: "" };
  }

  const oauthState = generateState();

  try {
    await ensureCallbackServer({
      strictPort: Boolean(oauthConfig.clientId) || oauthConfig.redirectUri !== undefined,
      oauthState,
      reserveState: true,
    });
  } catch (error) {
    clearOAuthState(serverName);
    throw error;
  }

  let capturedUrl: URL | undefined;
  const authProvider = new McpOAuthProvider(serverName, serverUrl, oauthConfig, {
    onRedirect: async (url) => { capturedUrl = url; },
  });

  try {
    const storedAuth = getAuthForUrl(serverName, serverUrl);
    if (storedAuth?.clientInfo && !oauthConfig.clientId) {
      if (!storedAuth.tokens) {
        clearClientInfo(serverName);
        clearCodeVerifier(serverName);
        clearOAuthState(serverName);
      } else {
        const redirectUris = storedAuth.clientInfo.redirectUris;
        if (!Array.isArray(redirectUris) || !redirectUris.includes(authProvider.redirectUrl ?? "")) {
          clearClientInfo(serverName);
          clearTokens(serverName);
          clearCodeVerifier(serverName);
          clearOAuthState(serverName);
        }
      }
    }

    updateOAuthState(serverName, oauthState, serverUrl);
    const result = await runSdkAuth(authProvider, { serverUrl });

    if (result === "AUTHORIZED") {
      releaseCallbackServer(oauthState);
      clearOAuthState(serverName);
      return { authorizationUrl: "" };
    }
    if (!capturedUrl) {
      throw new UnauthorizedError("OAuth authorization URL was not provided");
    }

    pendingTransports.set(
      serverName,
      new StreamableHTTPClientTransport(new URL(serverUrl), { authProvider }),
    );
    return { authorizationUrl: capturedUrl.toString() };
  } catch (error) {
    releaseCallbackServer(oauthState);
    clearOAuthState(serverName);
    throw error;
  }
}

/**
 * Complete OAuth flow with the authorization code received by the callback server.
 */
export async function completeAuth(
  serverName: string,
  authorizationCode: string,
): Promise<AuthStatus> {
  const transport = pendingTransports.get(serverName);
  if (!transport) {
    throw new Error(`No pending OAuth flow for server: ${serverName}`);
  }

  const oauthState = getOAuthState(serverName);

  try {
    await transport.finishAuth(authorizationCode);
    return "authenticated";
  } finally {
    if (oauthState) releaseCallbackServer(oauthState);
    clearOAuthState(serverName);
    pendingTransports.delete(serverName);
    await transport.close().catch(() => {});
  }
}

/**
 * Full authenticate flow — starts auth, waits for callback, completes auth.
 * Used when the backend can handle the full flow (callback server receives the code).
 */
export async function authenticate(
  serverName: string,
  serverUrl: string,
  config?: McpServerConfig,
): Promise<AuthStatus> {
  const inFlight = pendingAuthentications.get(serverName);
  if (inFlight) return inFlight;

  const operation = (async (): Promise<AuthStatus> => {
    const { authorizationUrl } = await startAuth(serverName, serverUrl, config);

    if (!authorizationUrl) return "authenticated";

    const oauthState = getOAuthState(serverName);
    if (!oauthState) {
      throw new Error("OAuth state not found - this should not happen");
    }

    const callbackPromise = waitForCallback(oauthState);

    // In web context, we log the URL for the frontend to pick up
    console.log(`MCP Auth: Authorization URL for ${serverName}: ${authorizationUrl}`);

    try {
      // Wait for the callback server to receive the code
      const code = await callbackPromise;

      const storedState = getOAuthState(serverName);
      if (storedState !== oauthState) {
        clearOAuthState(serverName);
        throw new Error("OAuth state mismatch - potential CSRF attack");
      }
      clearOAuthState(serverName);

      return await completeAuth(serverName, code);
    } catch (error) {
      cancelPendingCallback(oauthState);
      clearOAuthState(serverName);
      const pendingTransport = pendingTransports.get(serverName);
      if (pendingTransport) {
        pendingTransports.delete(serverName);
        await pendingTransport.close().catch(() => {});
      }
      throw error;
    }
  })();

  pendingAuthentications.set(serverName, operation);
  try {
    return await operation;
  } finally {
    if (pendingAuthentications.get(serverName) === operation) {
      pendingAuthentications.delete(serverName);
    }
  }
}

export async function getAuthStatus(serverName: string): Promise<AuthStatus> {
  if (!hasStoredTokens(serverName)) return "not_authenticated";
  const expired = isTokenExpired(serverName);
  return expired ? "expired" : "authenticated";
}

export async function removeAuth(serverName: string): Promise<void> {
  const oauthState = getOAuthState(serverName);
  if (oauthState) cancelPendingCallback(oauthState);
  const pendingTransport = pendingTransports.get(serverName);
  if (pendingTransport) {
    pendingTransports.delete(serverName);
    await pendingTransport.close().catch(() => {});
  }
  clearAllCredentials(serverName);
  clearOAuthState(serverName);
}

export async function shutdownOAuth(): Promise<void> {
  await stopCallbackServer();
}
