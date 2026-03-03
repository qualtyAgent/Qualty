// ============================================
// realtimeFeedAdapter.ts — Live feed / realtime data adapter
// ============================================
// Matches claims about live feeds, activity timelines, streaming data, and
// realtime updates — common in DeFi dashboards, DEX trade feeds, and
// on-chain activity trackers.
// Forces the Investigator to observe over time (not just snapshot once)
// and requires the Judge to see evidence of data actually changing.

import { ClaimAdapter } from './types';

// Keywords that indicate a realtime/live data feature.
// Tested against claim.claim + claim.passCondition for per-claim matching.
const REALTIME_HINT = /\b(live|stream|feed|activity|timeline|realtime|real[\s-]?time)\b/i;

// Words that signal "live" means "operational / currently active" rather than
// "streaming / updating in real-time." When these appear alongside "live,"
// the claim is about a backend data layer — not a realtime feed.
const API_CONTEXT_HINT = /\b(endpoint|endpoints|database|provider|providers|api|verification)\b/i;

export const realtimeFeedAdapter: ClaimAdapter = {
  id: 'realtime-feed',
  // Second highest confidence (launchpad=0.85, tokenAuth=0.7).
  // "Live feed" keywords are high-signal — if a claim mentions "live" or "feed,"
  // it's almost certainly about realtime data, not a static page.
  confidence: 0.75,

  /**
   * Per-claim match: checks claim text + pass condition for realtime keywords.
   * A site can have 3 claims and only the one about "live trading feed"
   * will activate this adapter.
   *
   * Excludes claims where "live" is used in an API/database context
   * (e.g. "live endpoint database") — there "live" means "operational,"
   * not "streaming data." Those claims belong to the token-auth API adapter.
   */
  matchesClaim(claim) {
    const text = `${claim.claim} ${claim.passCondition}`;
    if (!REALTIME_HINT.test(text)) return false;

    // If the only realtime keyword is "live" and the claim also has strong
    // API/database signals, this is an API claim, not a realtime feed claim.
    // Check by stripping "live" from the text and seeing if other realtime
    // keywords still match — if not, "live" was the sole trigger and the
    // API context should take priority.
    if (API_CONTEXT_HINT.test(text)) {
      const withoutLive = text.replace(/\blive\b/gi, '');
      if (!REALTIME_HINT.test(withoutLive)) return false;
    }

    return true;
  },

  /**
   * Advisory hints injected into the preflight context block.
   * These are suggestions the investigator may follow — the hard enforcement
   * comes from investigatorDirective() below.
   */
  claimHints(claim) {
    if (!REALTIME_HINT.test(`${claim.claim} ${claim.passCondition}`)) return [];
    return [
      'This is a realtime/live data claim. Navigate to the feed or activity page.',
      'Take note of the current content (timestamps, entry count, values), then wait at least 10 seconds.',
      'After waiting, check if new entries appeared, timestamps updated, or values changed.',
      'Use run_javascript to check for active WebSocket connections: ' +
        'new Promise(r => r(performance.getEntriesByType("resource")' +
        '.filter(e => e.name.startsWith("wss://") || e.name.startsWith("ws://")).length))',
      'A single static screenshot is NOT enough — you must prove data changes over time.',
    ];
  },

  /**
   * Hard directive injected into the investigator's system prompt.
   * Unlike claimHints (advisory), this is a mandatory protocol block labeled
   * "ADAPTER DIRECTIVE" that the investigator treats as a hard rule.
   */
  investigatorDirective(claim) {
    if (!REALTIME_HINT.test(`${claim.claim} ${claim.passCondition}`)) return null;
    return `\
REALTIME FEED VERIFICATION PROTOCOL:
You MUST observe the feed over time. A single snapshot is NOT sufficient.
1. Navigate to the live feed / activity / timeline page
2. Record the current state: note timestamps, number of entries, or specific data values visible
3. Wait at least 10 seconds (use run_javascript with a setTimeout or just continue observing)
4. Take a fresh snapshot and compare: did new entries appear? Did timestamps change? Did values update?
5. Use run_javascript to check for WebSocket connections (ws:// or wss:// in network resources)
6. Report evidence: real_output_observed (strong) ONLY if you confirmed data changed between observations
7. If nothing changed after waiting, that is strong negative evidence — the feed is static/fake
Do NOT report the feed as real based on seeing data at a single point in time.
Static data styled to look live is a common larp pattern.`;
  },

  /**
   * Proof artifacts the Judge must see before returning "verified".
   * Without evidence of data changing over time, the Judge cannot call
   * a realtime feed claim verified — static data is the #1 larp pattern for feeds.
   */
  requiredProofArtifacts(claim) {
    if (!REALTIME_HINT.test(`${claim.claim} ${claim.passCondition}`)) return null;
    return ['Observed data change over time (new entries appeared or content updated during observation period)'];
  },
};
