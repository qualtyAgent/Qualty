/**
 * Centralized, typed application configuration.
 *
 * All environment variables are read once at module load time and exposed as
 * typed properties on the {@link CONFIG} object. Every file that needs config
 * imports from here instead of reading `process.env` directly.
 *
 * **Load order:** This module imports `load-env.ts` as its first side-effect,
 * which populates `process.env` from `.env` / `.env.local` files before any
 * reads happen. `.env.local` overrides `.env` (local dev secrets).
 *
 * @module
 */

// Ensure env vars are populated from .env / .env.local before we read anything.
import './utils/load-env';

import { parseClampedFloat, parseInt, readBoundedFloatEnv, readPositiveIntEnv } from './utils/parsing';

// ── Helpers ──────────────────────────────────────────────────────────

/**
 * Read a required environment variable or throw immediately.
 * Use this for vars where the app genuinely cannot function without them.
 *
 * @example
 * const secret = requireEnv('MY_SECRET'); // throws if missing
 */
export const requireEnv = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);

  return value;
};

// ── Section interfaces ───────────────────────────────────────────────

export interface AppConfig {
  port: number;
  /** Port for the standalone monitor process (default: 3002). */
  monitorPort: number;
  /** Production frontend origin for CORS (e.g. `https://qualty.io`). Localhost is always allowed. */
  clientDomain: string | undefined;
  /**
   * Number of trusted reverse-proxy hops in front of Express (e.g. 2 for Cloudflare → Traefik).
   * Controls Express's `trust proxy` setting — affects `req.ip`, `req.protocol`, and `req.hostname`.
   * 0 = disabled (local dev, no proxies).
   */
  trustProxy: number;
}

export interface DbConfig {
  host: string;
  port: number;
  username: string;
  password: string;
  /** Database name — constructed from DB_NAME_PREFIX in local dev if DB_NAME is not set. */
  database: string;
  /** Set `true` for SQL query logging. */
  logging: boolean;
  runMigrations: boolean;
  poolMax: number;
}

export interface AwsConfig {
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export interface ValkeyConfig {
  host: string;
  port: number;
  password: string | undefined;
}

export interface QueueConfig {
  /** BullMQ worker concurrency for browser verification jobs. */
  workerConcurrency: number;
  /** Max attempts per job (includes retries). Stalled jobs from deploys consume one attempt each. */
  jobAttempts: number;
}

export interface TwitterConfig {
  /** SocialData.tools API key — if not set, twitter analysis is skipped entirely. */
  socialDataApiKey: string | undefined;
  /** LLM temperature for claim extraction (0 = deterministic, clamped to [0, 1]). */
  claimExtractionTemperature: number;
  /** Anthropic model ID for claim extraction (e.g. `"claude-sonnet-4-5-20250929"`). */
  claimExtractionModel: string;
  /** SocialData.tools API base URL. */
  socialDataApiUrl: string;
  /** SocialData charges this amount (USD) per item returned (each tweet or profile = 1 item). */
  socialDataCostPerItem: number;
  /** Number of parallel date-range chunks for tweet fetching (splits account history). */
  parallelChunks: number;
  /** Cursor-paginated pages to fetch per chunk (~20 tweets per page). */
  pagesPerChunk: number;
  /** Max pages for the fallback sequential timeline fetch (shadow-banned accounts). */
  fallbackMaxPages: number;
  /** Timeout (ms) for SocialData API calls (profile fetch, tweet search). */
  fetchTimeoutMs: number;
  /** Timeout (ms) for the LLM claim extraction call. */
  llmTimeoutMs: number;
}

export interface LangfuseConfig {
  /** Required to enable tracing — if missing, all tracing is a no-op. */
  secretKey: string | undefined;
  /** Required to enable tracing — if missing, all tracing is a no-op. */
  publicKey: string | undefined;
  baseUrl: string;
  /** Parsed and clamped to [0, 1]. `undefined` if not set or invalid. */
  sampleRate: number | undefined;
  environment: string;
  release: string;
}

export interface AgentMailConfig {
  /** AgentMail API key — if not set, email auth is disabled. */
  agentmailApiKey: string | undefined;
  /** Whether email auth is configured (API key is present). */
  enabled: boolean;
  /** Interval (ms) between polls when waiting for an OTP email. */
  otpPollIntervalMs: number;
  /** Default timeout (ms) for waiting for an OTP email. */
  otpPollTimeoutMs: number;
  /** Default password used for filling sign-up forms. */
  defaultSignupPassword: string;
}

export interface BrowserConfig {
  /** Set `true` for headed Chromium with slowMo (debug mode). */
  visible: boolean;
  /**
   * WebSocket endpoint of a remote Playwright browser server (e.g. `ws://browser:3001`).
   * When set, the backend connects to a remote Chromium via `chromium.connect()` instead
   * of launching a local process. Used in both local dev and production for network
   * isolation — the browser container can reach the public internet but not internal
   * services (db, Valkey, etc.). Falls back to local launch when unset (only needed
   * for `BROWSER_VISIBLE=true` headed debugging).
   */
  wsEndpoint: string | undefined;
  /** Solana RPC endpoint — required together with funderPrivateKey for wallet infrastructure. */
  heliusRpcUrl: string | undefined;
  /** Funder wallet private key — required together with heliusRpcUrl for wallet infrastructure. */
  funderPrivateKey: string | undefined;
  /** Email auth configuration for browser agent verification. */
  email: AgentMailConfig;
}

export interface MonitorConfig {
  /** Whether the monitor feature is enabled (default: true). */
  enabled: boolean;
  /** Base URL of the API backend — used by the monitor process to trigger pipelines via HTTP. */
  apiBaseUrl: string;
  /** Shared secret for the internal pipeline endpoint. Empty = reject all (fail closed). */
  internalSecret: string;
  /** Number of recent tokens to keep in the ring buffer. */
  ringBufferSize: number;
  /** TTL in seconds for dedup keys (same website within this window is skipped). */
  dedupTtlSeconds: number;
  /** Max concurrent IPFS metadata fetches. */
  maxInFlight: number;
  /** Max queued events waiting for a free IPFS fetch slot. */
  maxQueueSize: number;
  /** Max tokens in the trade watchlist. */
  watchlistMaxSize: number;
  /** Minutes with no trades before a token is considered stale. */
  watchlistStaleTtlMinutes: number;
  /** Force-reconnect threshold for PumpPortal idle channel (default: 180_000 ms). */
  pumpPortalStaleThresholdMs: number;
  /** How often the PumpPortal staleness watchdog ticks (default: 60_000 ms). */
  pumpPortalWatchdogIntervalMs: number;
}

export interface DiscordConfig {
  /** Discord webhook URL for verification completion embeds — if not set, notifications are disabled. */
  webhookUrl: string | undefined;
  /**
   * Separate webhook URL for dev-facing service alerts (e.g. SocialData outage).
   * If not set, alerts are silently skipped — useful for dev / staging.
   */
  alertWebhookUrl: string | undefined;
}

export interface Config {
  app: AppConfig;
  db: DbConfig;
  aws: AwsConfig;
  valkey: ValkeyConfig;
  queue: QueueConfig;
  twitter: TwitterConfig;
  langfuse: LangfuseConfig;
  browser: BrowserConfig;
  monitor: MonitorConfig;
  discord: DiscordConfig;
}

// ── The config object (evaluated once at module load) ────────────────

export const CONFIG: Config = {
  app: {
    port: parseInt(process.env.PORT, 3000),
    monitorPort: parseInt(process.env.MONITOR_PORT, 3002),
    clientDomain: process.env.CLIENT_DOMAIN,
    trustProxy: readPositiveIntEnv('TRUST_PROXY', 0),
  },

  db: {
    host: process.env.DB_HOST ?? 'localhost',
    port: parseInt(process.env.DB_PORT, 5432),
    username: requireEnv('DB_USER_NAME'),
    password: requireEnv('DB_USER_PASSWORD'),
    database: process.env.DB_NAME ?? `${process.env.DB_NAME_PREFIX ?? 'qualty'}-dev`,
    logging: process.env.DB_LOGGING === 'true',
    runMigrations: process.env.RUN_DB_MIGRATIONS === 'true',
    poolMax: parseInt(process.env.DB_POOL_MAX, 20),
  },

  aws: {
    region: process.env.AWS_REGION ?? 'eu-central-1',
    accessKeyId: requireEnv('AWS_ACCESS_KEY_ID'),
    secretAccessKey: requireEnv('AWS_SECRET_ACCESS_KEY'),
  },

  valkey: {
    host: process.env.VALKEY_HOST ?? 'localhost',
    port: parseInt(process.env.VALKEY_PORT, 6379),
    password: process.env.VALKEY_PASSWORD || undefined,
  },

  queue: {
    workerConcurrency: parseInt(process.env.VERIFY_WORKER_CONCURRENCY, 5) || 5,
    jobAttempts: parseInt(process.env.VERIFY_JOB_ATTEMPTS, 3) || 3,
  },

  twitter: {
    socialDataApiUrl: 'https://api.socialdata.tools',
    socialDataApiKey: process.env.SOCIALDATA_API_KEY,
    socialDataCostPerItem: 0.0002,
    parallelChunks: 4,
    pagesPerChunk: 3,
    fallbackMaxPages: 15,
    fetchTimeoutMs: 10_000,
    llmTimeoutMs: 30_000,
    claimExtractionModel: process.env.CLAIM_EXTRACTION_MODEL ?? 'claude-sonnet-4-5-20250929',
    claimExtractionTemperature: readBoundedFloatEnv('CLAIM_EXTRACTION_TEMPERATURE', 0),
  },

  langfuse: {
    secretKey: process.env.LANGFUSE_SECRET_KEY,
    publicKey: process.env.LANGFUSE_PUBLIC_KEY,
    baseUrl: process.env.LANGFUSE_BASE_URL || 'http://localhost:9092',
    sampleRate: parseClampedFloat(process.env.LANGFUSE_SAMPLE_RATE),
    environment: process.env.LANGFUSE_ENVIRONMENT || process.env.NODE_ENV || 'development',
    release: process.env.LANGFUSE_RELEASE || process.env.APP_RELEASE || process.env.npm_package_version || 'dev',
  },

  browser: {
    visible: process.env.BROWSER_VISIBLE === 'true',
    wsEndpoint: process.env.BROWSER_WS_ENDPOINT ?? 'ws://localhost:3001',
    heliusRpcUrl: process.env.HELIUS_RPC_URL,
    funderPrivateKey: process.env.FUNDER_PRIVATE_KEY,
    email: {
      agentmailApiKey: process.env.AGENTMAIL_API_KEY,
      enabled: !!process.env.AGENTMAIL_API_KEY,
      otpPollIntervalMs: 2_000,
      otpPollTimeoutMs: 30_000,
      defaultSignupPassword: 'QualtyTest_2024!',
    },
  },

  monitor: {
    enabled: process.env.MONITOR_ENABLED !== 'false',
    apiBaseUrl: process.env.MONITOR_API_BASE_URL ?? 'http://localhost:3000',
    internalSecret: process.env.MONITOR_INTERNAL_SECRET ?? '',
    ringBufferSize: parseInt(process.env.MONITOR_RING_BUFFER_SIZE, 100),
    dedupTtlSeconds: parseInt(process.env.MONITOR_DEDUP_TTL, 3600),
    maxInFlight: parseInt(process.env.MONITOR_MAX_IN_FLIGHT, 20),
    maxQueueSize: parseInt(process.env.MONITOR_MAX_QUEUE_SIZE, 200),
    watchlistMaxSize: parseInt(process.env.MONITOR_WATCHLIST_MAX_SIZE, 50),
    watchlistStaleTtlMinutes: parseInt(process.env.MONITOR_WATCHLIST_STALE_TTL, 10),
    pumpPortalStaleThresholdMs: readPositiveIntEnv('PUMP_PORTAL_STALE_THRESHOLD_MS', 180_000),
    pumpPortalWatchdogIntervalMs: readPositiveIntEnv('PUMP_PORTAL_WATCHDOG_INTERVAL_MS', 60_000),
  },

  discord: {
    webhookUrl: process.env.DISCORD_WEBHOOK_URL,
    alertWebhookUrl: process.env.DISCORD_ALERT_WEBHOOK_URL,
  },
};
