// ============================================
// claimClassifier.ts — Deterministic claim lane classification
// ============================================
// Classifies each claim into one or more execution lanes before investigation:
//   - api: endpoint/HTTP/token/header/JSON behaviors
//   - realtime: live/feed/stream/ws/sse behaviors
//   - ui: interactive workflow claims
//
// Multi-lane is allowed. Unknown claims default to ui.

import { ClaimType, ExtractedClaim } from './types';

const API_HINT_WORDS = [
  'api',
  'endpoint',
  'http',
  'https',
  'request',
  'rest',
  'graphql',
  'rpc',
  'webhook',
  'header',
  'headers',
  'bearer',
  'token',
  'auth',
  'oauth',
  'json',
  'response',
  'status\\s*code',
];

const REALTIME_HINT_WORDS = [
  'realtime',
  'real-time',
  'live',
  'stream',
  'streaming',
  'feed',
  'activity\\s*feed',
  'timeline',
  'socket',
  'websocket',
  'ws',
  'sse',
  'eventsource',
  'subscribe',
];

const UI_HINT_WORDS = [
  'ui',
  'ux',
  'page',
  'screen',
  'button',
  'form',
  'input',
  'workflow',
  'wizard',
  'modal',
  'drawer',
  'tab',
  'toggle',
  'search',
  'click',
  'type',
  'submit',
  'generate',
  'copy',
];

const API_HINTS = new RegExp(`\\b(${API_HINT_WORDS.join('|')})\\b`, 'i');
const REALTIME_HINTS = new RegExp(`\\b(${REALTIME_HINT_WORDS.join('|')})\\b`, 'i');
const UI_HINTS = new RegExp(`\\b(${UI_HINT_WORDS.join('|')})\\b`, 'i');

const TEXTUAL_ENDPOINT = /\/[a-z0-9][a-z0-9/_-]*/i;

export function classifyClaimTypes(claim: ExtractedClaim): ClaimType[] {
  const text = `${claim.claim} ${claim.passCondition}`.toLowerCase();
  const lanes = new Set<ClaimType>();

  if (API_HINTS.test(text) || TEXTUAL_ENDPOINT.test(text)) lanes.add('api');
  if (REALTIME_HINTS.test(text)) lanes.add('realtime');
  if (UI_HINTS.test(text)) lanes.add('ui');

  // Realtime claims usually involve UI observations too.
  if (lanes.has('realtime')) lanes.add('ui');

  // Safe default for generic claims.
  if (lanes.size === 0) lanes.add('ui');

  return [...lanes];
}
