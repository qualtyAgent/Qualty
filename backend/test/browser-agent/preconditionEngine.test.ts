import assert from 'node:assert/strict';
import test from 'node:test';

import { evaluatePreconditions } from '../../src/services/browser-agent/preconditionEngine';
import { PreflightReport } from '../../src/services/browser-agent/types';

const basePreflight: PreflightReport = {
  techSignals: ['React'],
  navLinks: ['/app'],
  footerLinks: ['/docs'],
  knownEndpoints: [],
  authHints: [],
  cloudflare: false,
};

test('returns ACCESS_BLOCKED when cloudflare is detected', () => {
  const result = evaluatePreconditions({
    claim: { claim: 'API claim', pass_condition: 'GET /api returns data' },
    claimTypes: ['api'],
    preflight: { ...basePreflight, cloudflare: true },
    authBlocked: false,
    authType: null,
  });
  assert.equal(result.reasonCode, 'ACCESS_BLOCKED');
});

test('returns AUTH_REQUIRED when auth gate is detected', () => {
  const result = evaluatePreconditions({
    claim: { claim: 'Private API', pass_condition: 'POST /api with token works' },
    claimTypes: ['api'],
    preflight: basePreflight,
    authBlocked: true,
    authType: 'wallet-connect',
  });
  assert.equal(result.reasonCode, 'AUTH_REQUIRED');
  assert.equal(result.missing.length > 0, true);
});

test('returns AUTH_REQUIRED when api evidence shows 401/403 auth-required endpoint access', () => {
  const result = evaluatePreconditions({
    claim: { claim: 'Private API', pass_condition: 'POST /api with token works' },
    claimTypes: ['api'],
    preflight: basePreflight,
    authBlocked: false,
    authType: null,
    evidence: [
      {
        type: 'api',
        stage: 'interaction_possible',
        claim_fragment: 'Private API',
        location: 'https://example.com/api/private',
        payload: 'Endpoint exists but requires auth (401)',
        strength: 'medium',
      },
    ],
  });
  assert.equal(result.reasonCode, 'AUTH_REQUIRED');
  assert.equal(result.missing.length > 0, true);
});

test('does not return AUTH_REQUIRED from auth keywords without explicit 401/403', () => {
  const result = evaluatePreconditions({
    claim: { claim: 'Private API', pass_condition: 'POST /api with token works' },
    claimTypes: ['api'],
    preflight: basePreflight,
    authBlocked: false,
    authType: null,
    evidence: [
      {
        type: 'api',
        stage: 'interaction_possible',
        claim_fragment: 'Private API',
        location: 'https://example.com/api/private',
        payload: 'Endpoint requires auth header.',
        strength: 'medium',
      },
    ],
  });
  assert.equal(result.reasonCode, null);
  assert.equal(result.missing.length, 0);
});

test('does not return AUTH_REQUIRED for /api/auth endpoint that returns HTTP 200', () => {
  const result = evaluatePreconditions({
    claim: { claim: 'Private API', pass_condition: 'POST /api with token works' },
    claimTypes: ['api'],
    preflight: basePreflight,
    authBlocked: false,
    authType: null,
    evidence: [
      {
        type: 'api',
        stage: 'capability_detected',
        claim_fragment: 'Auth endpoint probe',
        location: 'https://example.com/api/auth/config',
        payload: 'http_request reached /api/auth/config with HTTP 200',
        strength: 'weak',
      },
    ],
  });
  assert.equal(result.reasonCode, null);
  assert.equal(result.missing.length, 0);
});

test('does not return AUTH_REQUIRED when strong execution success evidence already exists', () => {
  const result = evaluatePreconditions({
    claim: { claim: 'Private API', pass_condition: 'POST /api with token works' },
    claimTypes: ['api'],
    preflight: basePreflight,
    authBlocked: false,
    authType: null,
    evidence: [
      {
        type: 'api',
        stage: 'interaction_possible',
        claim_fragment: 'Private API',
        location: 'https://example.com/api/private',
        payload: 'Endpoint exists but requires auth (401)',
        strength: 'medium',
      },
      {
        type: 'api',
        stage: 'execution_succeeded',
        claim_fragment: 'Private API',
        location: 'https://example.com/api/private',
        payload: 'POST succeeded with valid token',
        strength: 'strong',
      },
    ],
  });
  assert.equal(result.reasonCode, null);
  assert.equal(result.missing.length, 0);
});

test('does not mark missing preconditions for absent docs/entrypoints alone', () => {
  const result = evaluatePreconditions({
    claim: { claim: 'Public API', pass_condition: 'GET /api/v1/data returns JSON' },
    claimTypes: ['api'],
    preflight: { ...basePreflight, navLinks: ['/home'], footerLinks: ['/about'] },
    authBlocked: false,
    authType: null,
  });
  assert.equal(result.reasonCode, null);
  assert.equal(result.missing.length, 0);
});

test('returns MISSING_PRECONDITION for item-interaction UI claim with empty dataset evidence', () => {
  const result = evaluatePreconditions({
    claim: {
      claim: 'Repository browser',
      pass_condition: 'Pass if clicking a repo loads its file tree and file contents',
    },
    claimTypes: ['ui'],
    preflight: basePreflight,
    authBlocked: false,
    authType: null,
    dataDependency: {
      datasetDependency: 'required',
      ingressExpected: true,
      ingressKindHints: ['ui_create'],
    },
    ingressProof: {
      producerPathFound: false,
      producerPathAttempted: false,
      producerPathBroken: false,
      producerPathBlockedByAuth: false,
      producerPathUnavailable: true,
      brokenSignals: [],
      attemptSignals: [],
    },
    evidence: [
      {
        type: 'ui',
        stage: 'capability_detected',
        claim_fragment: 'Repository browser',
        location: 'https://example.com/explore',
        payload: 'No repositories yet. Empty state shown.',
        strength: 'medium',
      },
    ],
  });
  assert.equal(result.reasonCode, 'MISSING_PRECONDITION');
  assert.equal(result.missing.length > 0, true);
});

test('does not return MISSING_PRECONDITION when execution attempt already happened', () => {
  const result = evaluatePreconditions({
    claim: {
      claim: 'Repository browser',
      pass_condition: 'Pass if clicking a repo loads its file tree and file contents',
    },
    claimTypes: ['ui'],
    preflight: basePreflight,
    authBlocked: false,
    authType: null,
    dataDependency: {
      datasetDependency: 'required',
      ingressExpected: true,
      ingressKindHints: ['ui_create'],
    },
    ingressProof: {
      producerPathFound: true,
      producerPathAttempted: true,
      producerPathBroken: false,
      producerPathBlockedByAuth: false,
      producerPathUnavailable: false,
      brokenSignals: [],
      attemptSignals: ['execution_attempted_or_http_probe'],
    },
    evidence: [
      {
        type: 'ui',
        stage: 'capability_detected',
        claim_fragment: 'Repository browser',
        location: 'https://example.com/explore',
        payload: 'No repositories yet. Empty state shown.',
        strength: 'medium',
      },
      {
        type: 'ui',
        stage: 'execution_attempted',
        claim_fragment: 'Repository browser',
        location: 'https://example.com/explore',
        payload: 'Tried opening a repository row.',
        strength: 'medium',
      },
    ],
  });
  assert.equal(result.reasonCode, null);
  assert.equal(result.missing.length, 0);
});

test('returns MISSING_PRECONDITION for required realtime claim with empty dataset and no broken ingress proof', () => {
  const result = evaluatePreconditions({
    claim: {
      claim: 'Live feed',
      pass_condition: 'Pass if live feed streams real-time commit activity',
    },
    claimTypes: ['realtime', 'ui'],
    preflight: basePreflight,
    authBlocked: false,
    authType: null,
    dataDependency: {
      datasetDependency: 'required',
      ingressExpected: true,
      ingressKindHints: ['realtime_source'],
    },
    ingressProof: {
      producerPathFound: false,
      producerPathAttempted: true,
      producerPathBroken: false,
      producerPathBlockedByAuth: false,
      producerPathUnavailable: true,
      brokenSignals: [],
      attemptSignals: ['execution_attempted_or_http_probe'],
    },
    evidence: [
      {
        type: 'ui',
        stage: 'capability_detected',
        claim_fragment: 'Live feed',
        location: 'https://example.com/live',
        payload: 'Waiting for commits... no activity yet',
        strength: 'medium',
      },
    ],
  });
  assert.equal(result.reasonCode, 'MISSING_PRECONDITION');
  assert.equal(result.missing.length > 0, true);
});

test('does not return MISSING_PRECONDITION when required claim has deterministic broken producer proof', () => {
  const result = evaluatePreconditions({
    claim: {
      claim: 'Commit API',
      pass_condition: 'Pass if commit endpoint accepts writes and returns commit ID',
    },
    claimTypes: ['api'],
    preflight: basePreflight,
    authBlocked: false,
    authType: null,
    dataDependency: {
      datasetDependency: 'required',
      ingressExpected: true,
      ingressKindHints: ['api_write'],
    },
    ingressProof: {
      producerPathFound: false,
      producerPathAttempted: true,
      producerPathBroken: true,
      producerPathBlockedByAuth: false,
      producerPathUnavailable: false,
      brokenSignals: ['all deterministic api candidates returned 404'],
      attemptSignals: ['execution_attempted_or_http_probe'],
    },
    evidence: [
      {
        type: 'negative',
        stage: 'negative',
        claim_fragment: 'Commit API',
        location: 'https://example.com/api/commit',
        payload: 'http_request returned 404 for /api/commit',
        strength: 'medium',
      },
    ],
  });
  assert.equal(result.reasonCode, null);
  assert.equal(result.missing.length, 0);
});
