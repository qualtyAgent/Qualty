import { forwardRef, Inject, Logger } from '@nestjs/common';
import { OnGatewayConnection, OnGatewayDisconnect, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import WebSocket, { Server } from 'ws';

import { MonitorFeedToken, MonitorInitMessage } from '../types/monitor';
import { MonitorService } from './monitor.service';

/**
 * WebSocket gateway for the Qualty Monitor live token feed.
 *
 * Listens on `/ws/monitor` and handles:
 * 1. **On connect:** Sends the current ring buffer snapshot as an `init` message.
 * 2. **On events:** Broadcasts token, mcap update, verified, and removal messages.
 */
@WebSocketGateway({ path: '/api/v1/ws/monitor' })
export class MonitorGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(MonitorGateway.name);

  @WebSocketServer()
  private server!: Server;

  private clientCount = 0;

  constructor(
    @Inject(forwardRef(() => MonitorService))
    private readonly monitorService: MonitorService,
  ) {}

  handleConnection(client: WebSocket): void {
    this.clientCount++;
    this.logger.log(`Client connected (${this.clientCount} total)`);

    const tokens = this.monitorService.getRecentTokens();
    const initMessage: MonitorInitMessage = { type: 'init', tokens };
    client.send(JSON.stringify(initMessage));
  }

  handleDisconnect(): void {
    this.clientCount = Math.max(0, this.clientCount - 1);
    this.logger.log(`Client disconnected (${this.clientCount} total)`);
  }

  /** Broadcasts a newly filtered token to all connected WebSocket clients. */
  broadcastToken(token: MonitorFeedToken): void {
    this.broadcast({ type: 'token', data: token });
  }

  /** Broadcasts a live market cap update. Also keeps the ring buffer in sync. */
  broadcastTokenUpdate(address: string, marketCapSol: number, marketCapUsd: number | null): void {
    this.monitorService.updateTokenMcap(address, marketCapSol, marketCapUsd);
    this.broadcast({
      type: 'token_update',
      address,
      marketCapSol,
      ...(marketCapUsd != null && { marketCapUsd }),
    });
  }

  /** Broadcasts a verified event. Also marks the token in the ring buffer. */
  broadcastTokenVerified(address: string): void {
    this.monitorService.markTokenVerified(address);
    this.broadcast({ type: 'token_verified', address });
  }

  /** Broadcasts a token removal. Also removes from the ring buffer. */
  broadcastTokenRemoved(address: string): void {
    this.monitorService.removeToken(address);
    this.broadcast({ type: 'token_removed', address });
  }

  /**
   * Sends a JSON payload to all connected clients with an open WebSocket.
   * If slow clients cause OOM, add a `client.bufferedAmount` check to skip
   * clients with too much queued data.
   */
  private broadcast(message: Record<string, unknown>): void {
    if (!this.server) return;

    const payload = JSON.stringify(message);

    this.server.clients.forEach((client) => {
      if (client.readyState !== WebSocket.OPEN) return;

      try {
        client.send(payload);
      } catch {
        // Client socket broke mid-send — skip it, don't kill the broadcast
      }
    });
  }
}
