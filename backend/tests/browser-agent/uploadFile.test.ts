import { generateTestJpeg, generateTestPng } from '../../src/services/browser-agent/tools/uploadFile';

describe('generateTestPng', () => {
  const png = generateTestPng();

  test('produces a buffer with PNG magic bytes', () => {
    // Every PNG starts with the 8-byte signature: 0x89 P N G \r \n 0x1A \n
    expect(png[0]).toBe(0x89);
    expect(png[1]).toBe(0x50); // P
    expect(png[2]).toBe(0x4e); // N
    expect(png[3]).toBe(0x47); // G
    expect(png[4]).toBe(0x0d); // \r
    expect(png[5]).toBe(0x0a); // \n
    expect(png[6]).toBe(0x1a);
    expect(png[7]).toBe(0x0a); // \n
  });

  test('has correct IHDR dimensions (200x200)', () => {
    // IHDR chunk starts after the 8-byte signature + 4-byte length + 4-byte "IHDR" type
    // Bytes 16-19: width (big-endian), bytes 20-23: height (big-endian)
    const width = (png[16] << 24) | (png[17] << 16) | (png[18] << 8) | png[19];
    const height = (png[20] << 24) | (png[21] << 16) | (png[22] << 8) | png[23];
    expect(width).toBe(200);
    expect(height).toBe(200);
  });

  test('contains IHDR, IDAT, and IEND chunk types', () => {
    const str = png.toString('ascii');
    expect(str).toContain('IHDR');
    expect(str).toContain('IDAT');
    expect(str).toContain('IEND');
  });

  test('is deterministic (same buffer on repeat calls)', () => {
    const png2 = generateTestPng();
    expect(Buffer.compare(png, png2)).toBe(0);
  });

  test('has reasonable size (under 2KB for a 200x200 solid-color image)', () => {
    // A solid-color 200x200 PNG compresses extremely well
    expect(png.length).toBeGreaterThan(50);
    expect(png.length).toBeLessThan(2000);
  });
});

describe('generateTestJpeg', () => {
  const jpeg = generateTestJpeg();

  test('produces a buffer with JPEG magic bytes (SOI marker)', () => {
    // JPEG files start with 0xFF 0xD8 (Start of Image)
    expect(jpeg[0]).toBe(0xff);
    expect(jpeg[1]).toBe(0xd8);
  });

  test('ends with EOI marker', () => {
    // JPEG files end with 0xFF 0xD9 (End of Image)
    expect(jpeg[jpeg.length - 2]).toBe(0xff);
    expect(jpeg[jpeg.length - 1]).toBe(0xd9);
  });

  test('contains JFIF identifier', () => {
    // APP0 marker contains "JFIF\0" at bytes 4-8 of the APP0 segment
    const jfif = jpeg.toString('ascii');
    expect(jfif).toContain('JFIF');
  });

  test('is deterministic (same buffer on repeat calls)', () => {
    const jpeg2 = generateTestJpeg();
    expect(Buffer.compare(jpeg, jpeg2)).toBe(0);
  });

  test('has reasonable size (under 5KB for a 200x200 solid-color image)', () => {
    expect(jpeg.length).toBeGreaterThan(50);
    expect(jpeg.length).toBeLessThan(5000);
  });
});

describe('executeUploadFile', () => {
  // We only test the error/edge cases that don't need a real Playwright Page.
  // Integration tests with a real browser belong in a separate E2E suite.

  // Import the function to test
  const { executeUploadFile } = require('../../src/services/browser-agent/tools/uploadFile');

  // Minimal mock VLog
  const mockVlog = { log: jest.fn() };

  test('returns error for invalid file_type', async () => {
    // Create a minimal Page mock that won't be touched because we bail early
    const mockPage = {} as any;
    const emptyRefMap = new Map();

    const result = await executeUploadFile(mockPage, { file_type: 'gif' }, emptyRefMap, mockVlog);
    expect(result.text).toContain('file_type must be "png" or "jpeg"');
    expect(result.guidanceRequested).toBe(false);
  });

  test('returns "not found" when page has no file inputs', async () => {
    // Mock a Page where locator().count() returns 0
    const mockPage = {
      locator: jest.fn().mockReturnValue({
        first: jest.fn().mockReturnValue({
          count: jest.fn().mockResolvedValue(0),
        }),
      }),
    } as any;
    const emptyRefMap = new Map();

    const result = await executeUploadFile(mockPage, {}, emptyRefMap, mockVlog);
    expect(result.text).toContain('Could not find a file input');
    expect(result.guidanceRequested).toBe(false);
  });

  test('defaults to png when file_type is not provided', async () => {
    // Verify the tool picks PNG by default by checking the upload message
    const mockPage = {
      locator: jest.fn().mockReturnValue({
        first: jest.fn().mockReturnValue({
          count: jest.fn().mockResolvedValue(1),
          evaluate: jest.fn().mockResolvedValue(true), // is file input
          setInputFiles: jest.fn().mockResolvedValue(undefined),
        }),
      }),
    } as any;
    const emptyRefMap = new Map();

    const result = await executeUploadFile(mockPage, {}, emptyRefMap, mockVlog);
    expect(result.text).toContain('test-image.png');
    expect(result.text).toContain('PNG');
  });
});
