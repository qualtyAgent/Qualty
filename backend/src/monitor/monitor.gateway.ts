import { Logger, OnModuleInit } from '@nestjs/common';
import { OnGatewayConnection, OnGatewayDisconnect, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import WebSocket, { Server } from 'ws';

import { CONFIG } from '../config';
import { MonitorPubSubService } from './monitor-pubsub.service';

/**
 * WebSocket gateway for the Qualty Monitor live token feed.
 *
 * Listens on `/api/v1/ws/monitor`. All replicas run this gateway.
 * Live data flows from the leader → Valkey Pub/Sub → all gateways → all clients.
 *
 * The gateway no longer depends on MonitorService (no circular dep).
 * New clients receive a lightweight `init` message; the full token list
 * is loaded via the REST endpoint (`GET /api/v1/monitor/tokens`).
 */
@WebSocketGateway({ path: '/api/v1/ws/monitor' })
export class MonitorGateway implements OnGatewayConnection, OnGatewayDisconnect, OnModuleInit {
  private readonly logger = new Logger(MonitorGateway.name);

  @WebSocketServer()
  private server!: Server;

  private clientCount = 0;

  constructor(private readonly monitorPubSubService: MonitorPubSubService) {}

  async onModuleInit(): Promise<void> {
    if (!CONFIG.monitor.enabled) return;

    // Forward all Pub/Sub events to local WebSocket clients
    this.monitorPubSubService.onBroadcast((event) => this.broadcast(event));
  }

  handleConnection(client: WebSocket): void {
    this.clientCount++;
    this.logger.log(`Client connected (${this.clientCount} total)`);

    // Send a lightweight init — frontend loads the full list via REST
    client.send(JSON.stringify({ type: 'init' }));
  }

  handleDisconnect(): void {
    this.clientCount = Math.max(0, this.clientCount - 1);
    this.logger.log(`Client disconnected (${this.clientCount} total)`);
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
