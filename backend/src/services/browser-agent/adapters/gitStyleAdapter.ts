import { ClaimAdapter } from './types';

const REPO_HINT = /\b(repo|repository|commit|commits|diff|pull request|pr|changelog)\b/i;

export const gitStyleAdapter: ClaimAdapter = {
  id: 'git-style',
  confidence: 0.8,
  matches(url, preflight) {
    const links = [...preflight.navLinks, ...preflight.footerLinks].join(' ');
    return /github|gitlab|bitbucket/i.test(url.hostname) || REPO_HINT.test(links);
  },
  claimHints(claim) {
    const hints: string[] = [];
    if (REPO_HINT.test(`${claim.claim} ${claim.pass_condition}`)) {
      hints.push('Use repository/activity routes and verify commit/diff artifacts with direct endpoint probes.');
    }
    return hints;
  },
  deterministicProbes(baseUrl) {
    return [
      { kind: 'http', method: 'GET', url: `${baseUrl.replace(/\/+$/, '')}/commits`, note: 'Commit history route' },
      { kind: 'http', method: 'GET', url: `${baseUrl.replace(/\/+$/, '')}/api/commits`, note: 'Commit API route' },
    ];
  },
};
