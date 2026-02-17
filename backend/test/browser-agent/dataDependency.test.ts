import assert from 'node:assert/strict';
import test from 'node:test';

import { classifyClaimDataDependency } from '../../src/services/browser-agent/dataDependency';

test('classifies realtime/live claims as required dependency', () => {
  const result = classifyClaimDataDependency(
    {
      claim: 'Live feed',
      pass_condition: 'Pass if live feed updates in real-time with new commits',
    },
    ['realtime', 'ui'],
  );
  assert.equal(result.datasetDependency, 'required');
  assert.equal(result.ingressExpected, true);
  assert.equal(result.ingressKindHints.includes('realtime_source'), true);
});

test('classifies api write claims as required dependency', () => {
  const result = classifyClaimDataDependency(
    {
      claim: 'Commit API',
      pass_condition: 'Pass if POST /api/agent/repos/{id}/commit returns successful commit ID',
    },
    ['api'],
  );
  assert.equal(result.datasetDependency, 'required');
  assert.equal(result.ingressKindHints.includes('api_write'), true);
});

test('classifies static docs/navigation claims as none', () => {
  const result = classifyClaimDataDependency(
    {
      claim: 'Documentation link',
      pass_condition: 'Pass if docs link exists and opens manual page',
    },
    ['ui'],
  );
  assert.equal(result.datasetDependency, 'none');
  assert.equal(result.ingressExpected, false);
});

test('defaults dashboard-only wording to optional when no ingress hint exists', () => {
  const result = classifyClaimDataDependency(
    {
      claim: 'Analytics dashboard',
      pass_condition: 'Pass if dashboard page renders overview widgets',
    },
    ['ui'],
  );
  assert.equal(result.datasetDependency, 'optional');
});
