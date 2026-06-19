import type { McpServerConfig } from "./mcp-config.js";
import { getMcpManager } from "./mcp-manager.js";

export type ReconnectCallback = (serverName: string) => void;

export class McpLifecycleManager {
  private keepAliveServers = new Map<string, McpServerConfig>();
  private allServers = new Map<string, McpServerConfig>();
  private serverSettings = new Map<string, { idleTimeout?: number }>();
  private globalIdleTimeout = 10 * 60 * 1000; // 10 minutes default
  private healthCheckInterval?: NodeJS.Timeout;
  private onReconnect?: ReconnectCallback;
  private onIdleShutdown?: (serverName: string) => void;

  setReconnectCallback(callback: ReconnectCallback): void {
    this.onReconnect = callback;
  }

  setIdleShutdownCallback(callback: (serverName: string) => void): void {
    this.onIdleShutdown = callback;
  }

  registerServer(config: McpServerConfig): void {
    this.allServers.set(config.name, config);
    if (config.lifecycle === "keep-alive") {
      this.keepAliveServers.set(config.name, config);
    }
    if (config.idleTimeout !== undefined) {
      this.serverSettings.set(config.name, { idleTimeout: config.idleTimeout });
    }
  }

  unregisterServer(name: string): void {
    this.allServers.delete(name);
    this.keepAliveServers.delete(name);
    this.serverSettings.delete(name);
  }

  setGlobalIdleTimeout(minutes: number): void {
    this.globalIdleTimeout = minutes * 60 * 1000;
  }

  startHealthChecks(intervalMs = 30000): void {
    this.healthCheckInterval = setInterval(() => {
      this.checkConnections().catch((err) => {
        console.error("MCP lifecycle health check error:", err);
      });
    }, intervalMs);
    this.healthCheckInterval.unref();
  }

  private async checkConnections(): Promise<void> {
    const manager = getMcpManager();

    // Reconnect dropped keep-alive servers
    for (const [name, config] of this.keepAliveServers) {
      const conn = manager.getConnection(name);
      if (!conn || conn.state !== "connected") {
        try {
          await manager.connect(config);
          console.log(`MCP: reconnected keep-alive server "${name}"`);
          this.onReconnect?.(name);
        } catch (err) {
          console.error(`MCP: failed to reconnect "${name}":`, err);
        }
      } else {
        // Active ping to detect half-open connections
        try {
          await conn.ping();
        } catch {
          console.warn(`MCP: ping failed for keep-alive server "${name}", reconnecting`);
          await manager.disconnect(name);
          try {
            await manager.connect(config);
            console.log(`MCP: reconnected keep-alive server "${name}" after ping failure`);
            this.onReconnect?.(name);
          } catch (err) {
            console.error(`MCP: failed to reconnect "${name}" after ping failure:`, err);
          }
        }
      }
    }

    // Disconnect idle servers
    for (const [name] of this.allServers) {
      if (this.keepAliveServers.has(name)) continue;
      const timeout = this.getIdleTimeout(name);
      if (timeout > 0 && manager.isIdle(name, timeout)) {
        await manager.disconnect(name);
        console.log(`MCP: idle timeout disconnected "${name}"`);
        this.onIdleShutdown?.(name);
      }
    }
  }

  private getIdleTimeout(name: string): number {
    const perServer = this.serverSettings.get(name)?.idleTimeout;
    if (perServer !== undefined) return perServer * 60 * 1000;
    return this.globalIdleTimeout;
  }

  async gracefulShutdown(): Promise<void> {
    if (this.healthCheckInterval) {
      clearInterval(this.healthCheckInterval);
    }
  }
}
