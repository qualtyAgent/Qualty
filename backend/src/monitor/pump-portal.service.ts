import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Observable, Subject } from 'rxjs';
import WebSocket from 'ws';

import { CONFIG } from '../config';
import { MetricsRecorder } from '../infrastructure/metrics/metrics';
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
  private readonly metrics = MetricsRecorder.getInstance();

  private ws: WebSocket | null = null;
  private shuttingDown = false;
  private reconnectDelay = 1000;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Wall-clock ms of the last "useful" timestamp the watchdog measures idle
   * time against — the open handshake or any received event, whichever is
   * later. `0` means no connection has been established yet, in which case
   * the watchdog skips the check. Anchoring on the open timestamp (not the
   * first event) is what lets the watchdog catch the silent-connected
   * failure mode where the upstream accepts our subscriptions but never
   * pushes any data.
   */
  private lastEventAt = 0;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;

  private readonly tokenSubject = new Subject<PumpPortalEvent>();
  private readonly tradeSubject = new Subject<Record<string, unknown>>();

  /** Emits parsed new-token creation events. */
  readonly token$: Observable<PumpPortalEvent> = this.tokenSubject.asObservable();

  /** Emits raw trade events (parsed by consumers via trade-event-parser). */
  readonly trade$: Observable<Record<string, unknown>> = this.tradeSubject.asObservable();

  /** Mints currently subscribed to trade events — re-subscribed on reconnect. */
  private readonly activeTradeSubscriptions = new Set<string>();

  /**
   * Subscribes to trade events for the given mint addresses. Mints are added
   * to the active set unconditionally; if the socket isn't OPEN yet, they
   * stay queued and are sent on the next 'open' via the re-subscription
   * block. Symmetric with `unsubscribeTrades`, which mutates the set
   * regardless of socket state.
   */
  subscribeTrades(mints: string[]): void {
    if (mints.length === 0) return;
    for (const mint of mints) this.activeTradeSubscriptions.add(mint);

    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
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

      this.lastEventAt = Date.now();
      this.metrics.setPumpPortalSecondsSinceLastEvent(0);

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

    // No jitter: the monitor is a single-instance process, so there's no
    // herd of replicas to thin. Add +/-20% jitter back if the monitor ever
    // scales to multiple replicas, to avoid synchronized retry storms after
    // an upstream outage.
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

    // Defensive cleanup. Today's call sites (boot + reconnect timer set
    // from 'close') only reach here after the prior socket has already
    // emitted 'close', so this is normally a no-op. Kept as a guardrail
    // in case a future call path runs against a still-live socket --
    // listeners must be removed before terminate() so a synchronous
    // close emission can't re-fire the close handler.
    if (this.ws) {
      this.ws.removeAllListeners();
      this.ws.terminate();
      this.ws = null;
    }

    this.logger.log(`Connecting to PumpPortal at ${PUMP_PORTAL_WS_URL}`);
    this.ws = new WebSocket(PUMP_PORTAL_WS_URL);

    this.ws.on('open', () => {
      this.logger.log('Connected to PumpPortal — subscribing to new token events');
      this.reconnectDelay = 1000;
      // Anchor the watchdog on the open timestamp so a silent-connected
      // upstream (handshake accepted, zero events sent) is force-reconnected
      // after the threshold expires.
      this.lastEventAt = Date.now();
      this.startWatchdog();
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

  /**
   * Idempotently starts the staleness watchdog. Force-terminates the socket
   * (triggering the existing reconnect path) if no events have arrived for
   * `pumpPortalStaleThresholdMs` while the connection is OPEN.
   */
  private startWatchdog(): void {
    if (this.watchdogTimer || this.shuttingDown) return;
    this.watchdogTimer = setInterval(() => this.checkStale(), CONFIG.monitor.pumpPortalWatchdogIntervalMs);
    this.watchdogTimer.unref();
  }

  /** Stops the staleness watchdog. Idempotent. */
  private stopWatchdog(): void {
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  private checkStale(): void {
    // No connection opened yet, nothing to report or terminate. Unreachable through any public path today (watchdog
    // only starts after 'open' sets lastEventAt), but kept as a guard against future invariant changes that would
    // otherwise let the gauge publish garbage `Date.now() - 0` values.
    /* v8 ignore next -- @preserve */
    if (this.lastEventAt === 0) return;

    // Update the gauge unconditionally so Prometheus sees idle time grow
    // during reconnect attempts, not just while the socket is OPEN. This is
    // the window where the metric matters most.
    const idleMs = Date.now() - this.lastEventAt;
    this.metrics.setPumpPortalSecondsSinceLastEvent(idleMs / 1000);

    // Only force-terminate when the socket is OPEN. If we're already
    // reconnecting, terminate() is at best a no-op.
    if (this.ws?.readyState !== WebSocket.OPEN) return;

    if (idleMs > CONFIG.monitor.pumpPortalStaleThresholdMs) {
      this.logger.warn(
        `No PumpPortal events for ${Math.floor(idleMs / 1000)}s — terminating socket to force reconnect`,
      );
      this.ws.terminate();
    }
  }

  /** Returns the current WebSocket connection status for health checks. */
  getConnectionStatus(): 'connected' | 'reconnecting' | 'disconnected' {
    if (this.ws?.readyState === WebSocket.OPEN) return 'connected';
    if (this.reconnectTimer) return 'reconnecting';
    return 'disconnected';
  }

  /**
   * Seconds since the last received event, anchored on the socket open
   * timestamp until the first event arrives. Returns null if no connection
   * has ever been opened. Keeps climbing during reconnect, so callers can
   * distinguish "TCP open" from "events flowing".
   */
  getIdleSeconds(): number | null {
    if (this.lastEventAt === 0) return null;

    return Math.round((Date.now() - this.lastEventAt) / 1000);
  }

  /**
   * Disconnects from PumpPortal without completing the full shutdown sequence.
   */
  disconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.stopWatchdog();

    if (this.ws) {
      this.ws.removeAllListeners();
      this.ws.close();
      this.ws = null;
    }

    this.activeTradeSubscriptions.clear();
    this.reconnectDelay = 1000;
    this.lastEventAt = 0;
    this.logger.log('Disconnected from PumpPortal');
  }

  async onModuleDestroy(): Promise<void> {
    this.shuttingDown = true;
    this.disconnect();
    this.tokenSubject.complete();
    this.tradeSubject.complete();
  }
}
