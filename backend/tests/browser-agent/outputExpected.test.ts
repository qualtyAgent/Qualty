import { isOutputExpected } from '../../src/services/browser-agent/agents';

describe('isOutputExpected', () => {
  // ---- Should match (true positives) ----

  test('matches "copy url"', () => {
    expect(isOutputExpected('Copy URL to clipboard')).toBe(true);
  });

  test('matches "generate embed code"', () => {
    expect(isOutputExpected('Generate embed code for the widget')).toBe(true);
  });

  test('matches "generate API key"', () => {
    expect(isOutputExpected('Generate key for API access')).toBe(true);
  });

  test('matches "generate QR code"', () => {
    expect(isOutputExpected('Generate QR code for the payment')).toBe(true);
  });

  test('matches "generate report"', () => {
    expect(isOutputExpected('Generate report for the dashboard')).toBe(true);
  });

  test('matches "generate PDF"', () => {
    expect(isOutputExpected('Generate pdf of the invoice')).toBe(true);
  });

  test('matches "generate CSV"', () => {
    expect(isOutputExpected('Generate CSV export of transactions')).toBe(true);
  });

  test('matches "generate image"', () => {
    expect(isOutputExpected('Generate image from the chart')).toBe(true);
  });

  test('matches "generate link"', () => {
    expect(isOutputExpected('Generate link to share the result')).toBe(true);
  });

  test('matches "generate url"', () => {
    expect(isOutputExpected('Generate url for the referral program')).toBe(true);
  });

  test('matches "generate file"', () => {
    expect(isOutputExpected('Generate file with the data')).toBe(true);
  });

  test('matches "generate json"', () => {
    expect(isOutputExpected('Generate JSON config for the bot')).toBe(true);
  });

  test('matches "generate code"', () => {
    expect(isOutputExpected('Generate code snippet for integration')).toBe(true);
  });

  test('matches "export"', () => {
    expect(isOutputExpected('Export the chart as PNG')).toBe(true);
  });

  test('matches "download"', () => {
    expect(isOutputExpected('Download the transaction history')).toBe(true);
  });

  test('matches "embed"', () => {
    expect(isOutputExpected('Embed the widget on external sites')).toBe(true);
  });

  test('matches "browser.source"', () => {
    expect(isOutputExpected('View page via browser.source')).toBe(true);
  });

  test('matches "output"', () => {
    expect(isOutputExpected('Output the compiled binary')).toBe(true);
  });

  test('matches "zip"', () => {
    expect(isOutputExpected('Download as zip archive')).toBe(true);
  });

  test('matches "clipboard"', () => {
    expect(isOutputExpected('Copy to clipboard')).toBe(true);
  });

  // ---- Should NOT match (false positives prevented) ----

  test('bare "generate" does NOT match (e.g. "generate trade signals")', () => {
    expect(isOutputExpected('Generate trade signals based on AI analysis')).toBe(false);
  });

  test('"generate" at end of string does NOT match', () => {
    expect(isOutputExpected('The system can generate')).toBe(false);
  });

  test('"generate profit" does NOT match', () => {
    expect(isOutputExpected('Generate profit for holders')).toBe(false);
  });

  test('"generate yield" does NOT match', () => {
    expect(isOutputExpected('Generate yield through staking')).toBe(false);
  });

  test('"generate revenue" does NOT match', () => {
    expect(isOutputExpected('Generate revenue from fees')).toBe(false);
  });

  test('plain trading claim does NOT match', () => {
    expect(isOutputExpected('Leveraged perpetual trading terminal with up to 50x leverage')).toBe(false);
  });

  test('simulated trading does NOT match', () => {
    expect(isOutputExpected('Simulated trading mode for risk-free practice')).toBe(false);
  });
});
