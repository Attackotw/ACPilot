/**
 * acp/acp-client.ts — ACP protocol client.
 *
 * Spawns `kimi acp` as a child process, wraps stdio in an ACP
 * ClientSideConnection, and exposes a thin command surface
 * (connect / createSession / loadSession / prompt / cancel /
 * resolvePermission). Ported from kimi-code-gui's
 * electron/acp-client.ts, adapted for the Next.js server process
 * (no IPC bridge — called directly from the ACP runtime adapter).
 *
 * The CLI owns ALL agent state (config / OAuth / sessions / model).
 * This client only renders events + sends requests.
 */

import { spawn, type ChildProcess } from 'child_process';
import { Writable, Readable } from 'node:stream';
import {
  ClientSideConnection,
  ndJsonStream,
  type Agent,
  type Client,
  type InitializeResponse,
  type NewSessionResponse,
  type LoadSessionResponse,
  type ListSessionsResponse,
  type PromptResponse,
  type SessionNotification,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
} from '@agentclientprotocol/sdk';
import { resolveKimiPath } from './path-resolver';

interface PendingPermission {
  resolve: (response: RequestPermissionResponse) => void;
  reject: (err: Error) => void;
}

export type AcpPermissionDecision =
  | { outcome: 'cancelled' }
  | { outcome: 'selected'; optionId: string };

export class AcpClient {
  private child: ChildProcess | null = null;
  private conn: ClientSideConnection | null = null;
  private initResponse: InitializeResponse | null = null;
  private connected = false;
  private pendingPermissions = new Map<string, PendingPermission>();
  private updateListeners = new Set<(params: SessionNotification) => void>();
  private permissionListeners = new Set<(params: RequestPermissionRequest) => void>();
  private stderrListeners = new Set<(line: string) => void>();
  private stderrBuf = '';

  async connect(binPath?: string): Promise<InitializeResponse> {
    if (this.connected) return this.initResponse!;
    const bin = binPath || resolveKimiPath();
    if (!bin) throw new Error('kimi CLI not found. Configure path in Settings → ACP.');

    this.child = spawn(bin, ['acp'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env },
    });

    this.child.on('exit', () => {
      this.connected = false;
      for (const [, p] of this.pendingPermissions) p.reject(new Error('kimi process exited'));
      this.pendingPermissions.clear();
    });

    // stderr → line-buffered listener fan-out (incremental buffer, not
    // Buffer.concat — high-throughput O(n²) pitfall).
    this.child.stderr?.on('data', (chunk: Buffer) => {
      this.stderrBuf += chunk.toString();
      let idx: number;
      while ((idx = this.stderrBuf.indexOf('\n')) >= 0) {
        const line = this.stderrBuf.slice(0, idx);
        this.stderrBuf = this.stderrBuf.slice(idx + 1);
        for (const l of this.stderrListeners) l(line);
      }
    });

    // stdio must be converted to Web Streams before ndJsonStream.
    const stdinWeb = Writable.toWeb(this.child.stdin!) as WritableStream<Uint8Array>;
    const stdoutWeb = Readable.toWeb(this.child.stdout!) as ReadableStream<Uint8Array>;

    this.conn = new ClientSideConnection(
      (_agent: Agent) => {
        // Client implementation — the agent calls these back (reverse RPC).
        const clientImpl: Client = {
          sessionUpdate: async (params: SessionNotification) => {
            for (const l of this.updateListeners) l(params);
          },
          requestPermission: async (params: RequestPermissionRequest) => {
            return this.handlePermissionRequest(params);
          },
        };
        return clientImpl;
      },
      ndJsonStream(stdinWeb, stdoutWeb),
    );

    this.initResponse = await this.conn.initialize({
      protocolVersion: 1,
      clientInfo: { name: 'acpilot', version: '0.1.0' },
      clientCapabilities: {
        fs: { readTextFile: true, writeTextFile: false },
        terminal: false,
      },
    });
    this.connected = true;
    return this.initResponse;
  }

  private requireConnected(): void {
    if (!this.connected || !this.conn) throw new Error('ACP not connected');
  }

  async createSession(cwd: string): Promise<NewSessionResponse> {
    this.requireConnected();
    return await this.conn!.newSession({ cwd, mcpServers: [] });
  }

  async loadSession(sessionId: string, cwd: string): Promise<LoadSessionResponse> {
    this.requireConnected();
    // loadSession is an optional capability — guard against older kimi.
    if (!this.conn!.loadSession) {
      throw new Error('kimi version does not support loadSession');
    }
    return await this.conn!.loadSession({ sessionId, cwd, mcpServers: [] });
  }

  async listSessions(cwd?: string): Promise<ListSessionsResponse> {
    this.requireConnected();
    if (!this.conn!.listSessions) {
      throw new Error('kimi version does not support listSessions');
    }
    return await this.conn!.listSessions({ cwd: cwd ?? null });
  }

  async prompt(sessionId: string, text: string): Promise<PromptResponse> {
    this.requireConnected();
    return await this.conn!.prompt({ sessionId, prompt: [{ type: 'text', text }] });
  }

  async cancel(sessionId: string): Promise<void> {
    this.requireConnected();
    await this.conn!.cancel({ sessionId });
  }

  resolvePermission(sessionId: string, decision: AcpPermissionDecision): void {
    const pending = this.pendingPermissions.get(sessionId);
    if (!pending) return;
    this.pendingPermissions.delete(sessionId);
    if (decision.outcome === 'cancelled') {
      pending.resolve({ outcome: { outcome: 'cancelled' } });
    } else {
      pending.resolve({ outcome: { outcome: 'selected', optionId: decision.optionId } });
    }
  }

  private handlePermissionRequest(
    params: RequestPermissionRequest,
  ): Promise<RequestPermissionResponse> {
    return new Promise<RequestPermissionResponse>((resolve, reject) => {
      this.pendingPermissions.set(params.sessionId, { resolve, reject });
      for (const l of this.permissionListeners) l(params);
    });
  }

  onUpdate(cb: (params: SessionNotification) => void): () => void {
    this.updateListeners.add(cb);
    return () => this.updateListeners.delete(cb);
  }
  onPermissionRequest(cb: (params: RequestPermissionRequest) => void): () => void {
    this.permissionListeners.add(cb);
    return () => this.permissionListeners.delete(cb);
  }
  onStderr(cb: (line: string) => void): () => void {
    this.stderrListeners.add(cb);
    return () => this.stderrListeners.delete(cb);
  }

  async close(): Promise<void> {
    for (const [, p] of this.pendingPermissions) p.reject(new Error('closed'));
    this.pendingPermissions.clear();
    this.connected = false;
    this.child?.kill('SIGTERM');
    this.child = null;
    this.conn = null;
  }
}

/** Singleton ACP client for the server process. */
let _acpClient: AcpClient | null = null;
export function getAcpClient(): AcpClient {
  if (!_acpClient) _acpClient = new AcpClient();
  return _acpClient;
}
