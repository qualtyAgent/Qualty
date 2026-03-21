// ============================================
// tools/connectWallet.ts — Connect the session wallet via the site's UI
// ============================================
// Clicks through the site's own sign-in / connect flow rather than using
// JS shortcuts. The injected Phantom mock auto-approves everything
// (connect, signMessage, signTransaction), so once the right buttons
// are clicked the full auth handshake completes automatically.
//
// Accepts an optional `ref` parameter so the LLM can point at the
// exact button to click (e.g. "Sign in", "Connect Wallet"). When no
// ref is provided, the tool auto-detects common wallet button patterns.
//
// After clicking the target button, the tool checks for a wallet picker
// modal and clicks the Phantom option if found. This handles the common
// 2-step flow: click "Connect Wallet" → pick "Phantom" from the modal.
//
// For deeper flows (e.g. click "Sign in" → select "Wallet" tab → click
// "Connect with Phantom"), the first call opens the modal and returns
// the updated snapshot. The LLM then calls connect_wallet again with
// the ref for the next button in the chain.

import { Page } from 'playwright';

import { VLog } from '../logger';
import { EvidenceArtifact, RefEntry, SnapshotResult } from '../types';
import { extractDOM } from '../utils/domSummary';
import { executeClick } from './click';
import { ToolResult } from './executeTool';

// ── Browser-context JS snippets ─────────────────────────────────────

const CHECK_WALLET_STATE_JS = `
(() => {
  const solana = window.solana;
  if (!solana) return { exists: false, connected: false, publicKey: null };
  return {
    exists: true,
    connected: !!solana.isConnected,
    publicKey: solana.publicKey ? solana.publicKey.toString() : null,
  };
})()
`;

const CONNECT_PROVIDER_JS = `
(async () => {
  try {
    const resp = await window.solana.connect();
    return { connected: true, publicKey: resp.publicKey ? resp.publicKey.toString() : null };
  } catch (err) {
    return { connected: false, publicKey: null, error: (err && err.message) || 'connect() failed' };
  }
})()
`;

// ── Types ───────────────────────────────────────────────────────────

interface WalletState {
  exists: boolean;
  connected: boolean;
  publicKey: string | null;
}

interface ConnectResult {
  connected: boolean;
  publicKey: string | null;
  error?: string;
}

// ── Phantom modal detection ─────────────────────────────────────────

/** Try to find and click a Phantom option in a wallet picker modal. */
const tryClickPhantom = async (page: Page, vlog: VLog): Promise<boolean> => {
  const locators = [
    { locator: page.getByRole('button', { name: /phantom/i }).first(), label: 'button[phantom]' },
    {
      locator: page
        .getByRole('listitem')
        .filter({ hasText: /phantom/i })
        .first(),
      label: 'listitem[phantom]',
    },
  ];
  for (const { locator, label } of locators) {
    try {
      await locator.click({ timeout: 1500 });
      vlog.log(`  [connect_wallet] Phantom option clicked (${label})`);
      return true;
    } catch {
      // Try next
    }
  }
  return false;
};

// ── Main handler ────────────────────────────────────────────────────

export async function executeConnectWallet(
  page: Page,
  evidence: EvidenceArtifact[],
  vlog: VLog,
  refMap: Map<string, RefEntry>,
  ref?: string,
): Promise<ToolResult & { updatedSnapshot?: SnapshotResult }> {
  // 1. Provider guard
  const preCheck: WalletState = await page.evaluate(CHECK_WALLET_STATE_JS);
  if (!preCheck.exists) {
    return { text: 'No wallet provider available for this scan.' };
  }

  // 2. Ensure provider is ready (fast, idempotent — mock auto-approves)
  if (!preCheck.connected) {
    const result: ConnectResult = await page.evaluate(CONNECT_PROVIDER_JS);
    if (!result.connected) {
      return { text: `FAILED: Wallet provider connect failed: ${result.error}` };
    }
    vlog.log(`  [connect_wallet] Provider ready (${result.publicKey?.slice(0, 8)}...)`);
  }

  // 3. Pre-click snapshot for change detection
  vlog.human('Connecting wallet...');
  const preSnapshot = await extractDOM(page);

  // 4. Click the target button
  let clicked = false;

  if (ref) {
    // LLM specified which button to click
    const entry = refMap.get(ref);
    if (entry) {
      vlog.log(`  [connect_wallet] Clicking ref ${ref} → ${entry.role} "${entry.name}"`);
    } else {
      vlog.log(`  [connect_wallet] Clicking ref ${ref} (not in current refMap — will attempt recovery)`);
    }
    const clickResult = await executeClick(page, { ref }, refMap, vlog);
    clicked = clickResult.text.startsWith('Clicked');
  } else {
    // Auto-detect: try common wallet/sign-in button patterns via Playwright locators
    const patterns = [
      /connect\s*wallet/i,
      /select\s*wallet/i,
      /connect\s+with\s+phantom/i,
      /sign\s+in\s+with\s+phantom/i,
    ];
    for (const pattern of patterns) {
      try {
        await page.getByRole('button', { name: pattern }).first().click({ timeout: 1500 });
        vlog.log(`  [connect_wallet] Auto-detected button matching ${pattern}`);
        clicked = true;
        break;
      } catch {
        // Try next pattern
      }
    }
    if (!clicked) {
      vlog.log('  [connect_wallet] No ref provided and no auto-detected wallet button found');
    }
  }

  // 5. If we clicked something, wait for the page to react and check for Phantom modal
  let phantomClicked = false;
  if (clicked) {
    await page.waitForTimeout(500);
    phantomClicked = await tryClickPhantom(page, vlog);
    if (phantomClicked) {
      // Give the auth flow time to complete (nonce → signMessage → verify)
      await page.waitForTimeout(1500);
    }
  }

  // 6. Post-click snapshot
  const postSnapshot = await extractDOM(page);
  const pageChanged = postSnapshot.hash !== preSnapshot.hash;

  // 7. Check final wallet + page state
  const postCheck: WalletState = await page.evaluate(CHECK_WALLET_STATE_JS);
  const shortAddr = postCheck.publicKey?.slice(0, 8) ?? 'unknown';

  // Determine outcome
  const fullyConnected = postCheck.connected && pageChanged;

  // 8. Emit evidence
  evidence.push({
    type: 'ui',
    stage: fullyConnected ? 'interaction_possible' : 'execution_attempted',
    claim_fragment: 'wallet-connect auth gate',
    location: page.url(),
    payload: fullyConnected
      ? 'Wallet connected and page updated after sign-in flow.'
      : pageChanged
        ? 'Clicked wallet button — page changed but auth may not be complete yet.'
        : clicked
          ? 'Clicked wallet button but page did not change. A modal or tab selector may have appeared — ' +
            'check the snapshot for next steps.'
          : 'No wallet button found to click.',
    strength: 'medium',
  });

  // 9. Build response
  if (fullyConnected) {
    vlog.human('Wallet connected.');
    return {
      text: `CONNECTED: Wallet connected (${shortAddr}). Page content updated.`,
      updatedSnapshot: postSnapshot,
    };
  }

  if (pageChanged) {
    vlog.human('Wallet flow in progress.');
    return {
      text:
        `PARTIAL: Clicked button and page changed (${shortAddr}). ` +
        'Check the snapshot — if you see a wallet picker or sign-in modal, ' +
        'call connect_wallet again with the ref of the next button (e.g. "Wallet" tab or "Connect with Phantom").',
      updatedSnapshot: postSnapshot,
    };
  }

  if (clicked) {
    vlog.human('Wallet button clicked, checking for modal.');
    return {
      text:
        `PARTIAL: Clicked button but page hash unchanged (${shortAddr}). ` +
        'A modal or overlay may have appeared — call snapshot_interactive to see the current state, ' +
        'then call connect_wallet with the ref of the wallet option or sign-in button.',
      updatedSnapshot: postSnapshot,
    };
  }

  vlog.human('No wallet button found.');
  return {
    text:
      'No wallet button auto-detected. Pass a ref parameter pointing at the sign-in or connect button ' +
      'you see in the snapshot (e.g. connect_wallet(ref="@e8")).',
    updatedSnapshot: postSnapshot,
  };
}
