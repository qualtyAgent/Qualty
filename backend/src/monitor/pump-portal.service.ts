import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import WebSocket from 'ws';

import { PumpPortalEvent } from '../types/monitor';

/** PumpPortal's public WebSocket API — the only endpoint, no reason to make it configurable. */
const PUMP_PORTAL_WS_URL = 'wss://pumpportal.fun/api/data';

/**
 * Outbound WebSocket client that connects to the PumpPortal API
 * and listens for newly launched pump.fun tokens.
 *
 * On connect, subscribes to `subscribeNewToken` events. Each incoming
 * message with a `mint` field is parsed and forwarded to a callback.
 * Auto-reconnects with exponential backoff (1s → 30s cap).
 *
 * Unlike the MVP, this service does NOT auto-connect in `onModuleInit`.
 * The {@link MonitorService} calls `connect()` only when this replica
 * becomes the leader.
 */
@Injectable()
export class PumpPortalService implements OnModuleDestroy {
  private readonly logger = new Logger(PumpPortalService.name);

  private ws: WebSocket | null = null;
  private shuttingDown = false;
  private reconnectDelay = 1000;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  private onTokenCallback: ((event: PumpPortalEvent) => void) | null = null;
  private onTradeCallback: ((raw: Record<string, unknown>) => void) | null = null;

  /** Mints currently subscribed to trade events — re-subscribed on reconnect. */
  private readonly activeTradeSubscriptions = new Set<string>();

  /** Registers a callback for new token events. */
  onToken(callback: (event: PumpPortalEvent) => void): void {
    this.onTokenCallback = callback;
  }

  /** Registers a callback for trade events. */
  onTrade(callback: (raw: Record<string, unknown>) => void): void {
    this.onTradeCallback = callback;
  }

  /** Subscribes to trade events for the given mint addresses. */
  subscribeTrades(mints: string[]): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (mints.length === 0) return;

    for (const mint of mints) this.activeTradeSubscriptions.add(mint);
    this.ws.send(JSON.stringify({ method: 'subscribeTokenTrade', keys: mints }));
    this.logger.debug(`Subscribed to trades for ${mints.length} token(s)`);
  }

  /** Unsubscribes from trade events for the given mint addresses. */
  unsubscribeTrades(mints: string[]): void {
    if (mints.length === 0) return;
    for (const mint of mints) this.activeTradeSubscriptions.delete(mint);

    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ method: 'unsubscribeTokenTrade', keys: mints }));
    this.logger.debug(`Unsubscribed from trades for ${mints.length} token(s)`);
  }

  /**
   * Connects to PumpPortal WebSocket. Called by MonitorService when this
   * replica becomes the leader.
   */
  connect(): void {
    if (this.shuttingDown) return;

    const url = PUMP_PORTAL_WS_URL;
    this.logger.log(`Connecting to PumpPortal at ${url}`);

    this.ws = new WebSocket(url);

    this.ws.on('open', () => {
      this.logger.log('Connected to PumpPortal — subscribing to new token events');
      this.reconnectDelay = 1000;
      this.ws?.send(JSON.stringify({ method: 'subscribeNewToken' }));

      // Re-subscribe to trade events for all actively watched tokens
      if (this.activeTradeSubscriptions.size > 0) {
        const mints = [...this.activeTradeSubscriptions];
        this.ws?.send(JSON.stringify({ method: 'subscribeTokenTrade', keys: mints }));
        this.logger.log(`Re-subscribed to trades for ${mints.length} token(s)`);
      }
    });

    this.ws.on('message', (raw: WebSocket.Data) => {
      try {
        const data = JSON.parse(raw.toString()) as Record<string, unknown>;
        if (!data.mint || typeof data.mint !== 'string') return;

        if (data.uri && typeof data.uri === 'string') {
          const rawMcap = data.marketCapSol ?? data.market_cap_sol;
          const mcap = typeof rawMcap === 'number' && Number.isFinite(rawMcap) ? rawMcap : null;

          const event: PumpPortalEvent = {
            mint: data.mint as string,
            uri: data.uri as string,
            name: (data.name as string) ?? '',
            symbol: (data.symbol as string) ?? '',
            marketCapSol: mcap,
          };
          this.onTokenCallback?.(event);
        } else {
          this.onTradeCallback?.(data);
        }
      } catch {
        // Malformed JSON — skip
      }
    });

    this.ws.on('close', () => {
      this.logger.warn('PumpPortal connection closed');
      this.scheduleReconnect();
    });

    this.ws.on('error', (err) => {
      this.logger.error(`PumpPortal WebSocket error: ${err.message}`);
    });
  }

  async onModuleDestroy(): Promise<void> {
    this.shuttingDown = true;

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.ws) {
      this.ws.removeAllListeners();
      this.ws.close();
      this.ws = null;
    }
  }

  /** Schedules a reconnection attempt with exponential backoff (1s → 30s cap). */
  private scheduleReconnect(): void {
    if (this.shuttingDown) return;

    this.logger.log(`Reconnecting to PumpPortal in ${this.reconnectDelay / 1000}s...`);

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, this.reconnectDelay);
    this.reconnectTimer.unref();

    this.reconnectDelay = Math.min(this.reconnectDelay * 2, 30_000);
  }
}
