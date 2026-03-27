import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Observable, Subject } from 'rxjs';
import WebSocket from 'ws';

import { PumpPortalEvent } from '../types/monitor';

/** PumpPortal's public WebSocket API — the only endpoint, no reason to make it configurable. */
const PUMP_PORTAL_WS_URL = 'wss://pumpportal.fun/api/data';

/**
 * Outbound WebSocket client that connects to the PumpPortal API
 * and listens for newly launched pump.fun tokens.
 *
 * On connect, subscribes to `subscribeNewToken` events. Each incoming
 * message with a `mint` field is parsed and emitted via RxJS observables.
 * Auto-reconnects with exponential backoff (1s → 30s cap).
 *
 * Does NOT auto-connect in `onModuleInit` — {@link MonitorService} calls
 * `connect()` during startup after the watchlist is rebuilt.
 */
@Injectable()
export class PumpPortalService implements OnModuleDestroy {
  private readonly logger = new Logger(PumpPortalService.name);

  private ws: WebSocket | null = null;
  private shuttingDown = false;
  private reconnectDelay = 1000;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly tokenSubject = new Subject<PumpPortalEvent>();
  private readonly tradeSubject = new Subject<Record<string, unknown>>();

  /** Emits parsed new-token creation events. */
  readonly token$: Observable<PumpPortalEvent> = this.tokenSubject.asObservable();

  /** Emits raw trade events (parsed by consumers via trade-event-parser). */
  readonly trade$: Observable<Record<string, unknown>> = this.tradeSubject.asObservable();

  /** Mints currently subscribed to trade events — re-subscribed on reconnect. */
  private readonly activeTradeSubscriptions = new Set<string>();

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
   * Parses a raw WebSocket message and emits it to the appropriate subject.
   * Messages with a `uri` field are new token events; others are trade events.
   */
  private handleMessage(raw: WebSocket.Data): void {
    try {
      const data = JSON.parse(raw.toString()) as Record<string, unknown>;
      if (!data.mint || typeof data.mint !== 'string') return;

      if (data.uri && typeof data.uri === 'string') {
        const rawMcap = data.marketCapSol ?? data.market_cap_sol;
        const mcap = typeof rawMcap === 'number' && Number.isFinite(rawMcap) ? rawMcap : null;

        this.tokenSubject.next({
          mint: data.mint,
          uri: data.uri,
          name: (data.name as string) ?? '',
          symbol: (data.symbol as string) ?? '',
          marketCapSol: mcap,
        });
      } else {
        this.tradeSubject.next(data);
      }
    } catch {
      // Malformed JSON — skip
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

  /**
   * Connects to PumpPortal WebSocket. Called by MonitorService on startup.
   */
  connect(): void {
    if (this.shuttingDown) return;

    this.logger.log(`Connecting to PumpPortal at ${PUMP_PORTAL_WS_URL}`);
    this.ws = new WebSocket(PUMP_PORTAL_WS_URL);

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

    this.ws.on('message', (raw: WebSocket.Data) => this.handleMessage(raw));

    this.ws.on('close', () => {
      this.logger.warn('PumpPortal connection closed');
      this.scheduleReconnect();
    });

    this.ws.on('error', (err) => {
      this.logger.error(`PumpPortal WebSocket error: ${err.message}`);
    });
  }

  /** Returns the current WebSocket connection status for health checks. */
  getConnectionStatus(): 'connected' | 'reconnecting' | 'disconnected' {
    if (this.ws?.readyState === WebSocket.OPEN) return 'connected';
    if (this.reconnectTimer) return 'reconnecting';
    return 'disconnected';
  }

  /**
   * Disconnects from PumpPortal without completing the full shutdown sequence.
   */
  disconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.ws) {
      this.ws.removeAllListeners();
      this.ws.close();
      this.ws = null;
    }

    this.activeTradeSubscriptions.clear();
    this.reconnectDelay = 1000;
    this.logger.log('Disconnected from PumpPortal');
  }

  async onModuleDestroy(): Promise<void> {
    this.shuttingDown = true;
    this.disconnect();
    this.tokenSubject.complete();
    this.tradeSubject.complete();
  }
}
