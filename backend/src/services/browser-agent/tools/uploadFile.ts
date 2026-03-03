// ============================================
// tools/uploadFile.ts — Upload a generated test image to a file input
// ============================================
// Many sites require image/media uploads (token launch forms, profile setup,
// NFT minting). This tool generates a valid test image entirely in memory
// (no external dependencies) and uploads it via Playwright's buffer-based
// setInputFiles() API.
//
// Supports three targeting modes (tried in order):
// 1. Ref-based (preferred): upload_file({ ref: "@e5" })
//    Resolves the ref from the snapshot's refMap.
// 2. Selector-based: upload_file({ selector: "input[type=file]" })
//    Uses a CSS selector to find the file input.
// 3. Auto-detect fallback: finds the first <input type="file"> on the page.
//
// The filechooser event listener handles sites that use hidden file inputs
// triggered by a visible button — Playwright's filechooser event fires
// regardless of how the OS file picker is opened.
//
// STALE REF RECOVERY:
// Same pattern as click.ts and typeText.ts — if the provided ref is not
// in the current refMap, we take a fresh snapshot and retry once.

import { Page } from 'playwright';
import { deflateSync } from 'zlib';

import { VLog } from '../logger';
import { RefEntry, SnapshotResult } from '../types';
import { extractDOM } from '../utils/domSummary';

// ============================================
// In-memory test image generators
// ============================================
// Build valid PNG and JPEG buffers from raw bytes using only Node.js builtins.
// The images are 200x200px solid purple (#7c5cfc) — large enough to pass
// most site-side dimension validations while staying under 1KB.

/**
 * Write a 4-byte big-endian unsigned integer into a buffer at the given offset.
 * PNG uses network byte order (big-endian) for all multi-byte integers.
 */
const writeUInt32BE = (buf: Buffer, value: number, offset: number): void => {
  buf[offset] = (value >>> 24) & 0xff;
  buf[offset + 1] = (value >>> 16) & 0xff;
  buf[offset + 2] = (value >>> 8) & 0xff;
  buf[offset + 3] = value & 0xff;
};

/**
 * CRC32 lookup table — precomputed for all 256 byte values.
 * The PNG spec mandates CRC32 with polynomial 0xEDB88320 (reflected form).
 */
const CRC_TABLE: number[] = (() => {
  const table: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table.push(c);
  }
  return table;
})();

/**
 * Compute CRC32 checksum over a buffer.
 * Used by PNG chunks for integrity verification.
 */
const crc32 = (buf: Buffer): number => {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
};

/**
 * Build a single PNG chunk (the fundamental building block of the PNG format).
 * Each chunk has: [4-byte length][4-byte type][data bytes][4-byte CRC32].
 * The CRC covers the type + data bytes (not the length field).
 */
const buildPngChunk = (type: string, data: Buffer): Buffer => {
  const chunk = Buffer.alloc(12 + data.length);
  writeUInt32BE(chunk, data.length, 0);
  chunk.write(type, 4, 4, 'ascii');
  data.copy(chunk, 8);
  const crcInput = chunk.subarray(4, 8 + data.length);
  writeUInt32BE(chunk, crc32(crcInput), 8 + data.length);
  return chunk;
};

// Image dimensions — 200x200 passes most site validations without being suspiciously large
const IMG_WIDTH = 200;
const IMG_HEIGHT = 200;

// Brand purple RGB values (#7c5cfc)
const R = 0x7c;
const G = 0x5c;
const B = 0xfc;

/**
 * Generate a valid 200x200px solid-purple PNG buffer entirely in memory.
 * Uses the simplest PNG configuration: 8-bit RGB, no alpha, no interlacing.
 *
 * PNG structure:
 * 1. 8-byte magic signature (identifies the file as PNG)
 * 2. IHDR chunk (image header: dimensions, bit depth, color type)
 * 3. IDAT chunk (compressed pixel data using zlib deflate)
 * 4. IEND chunk (marks end of image)
 *
 * Raw pixel data format (before compression):
 * Each row starts with a filter byte (0x00 = no filter), followed by
 * RGB triplets for each pixel. So each row is 1 + (width * 3) bytes.
 */
export const generateTestPng = (): Buffer => {
  // Every PNG file starts with these exact 8 bytes
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  // IHDR: width, height, bit depth, color type, compression, filter, interlace
  const ihdr = Buffer.alloc(13);
  writeUInt32BE(ihdr, IMG_WIDTH, 0);
  writeUInt32BE(ihdr, IMG_HEIGHT, 4);
  ihdr[8] = 8; // 8 bits per channel
  ihdr[9] = 2; // Color type 2: RGB (no alpha)
  ihdr[10] = 0; // Compression: deflate
  ihdr[11] = 0; // Filter method: adaptive
  ihdr[12] = 0; // No interlacing

  // Build raw pixel data: each row = 1 filter byte + width * 3 RGB bytes
  const rowBytes = 1 + IMG_WIDTH * 3;
  const raw = Buffer.alloc(rowBytes * IMG_HEIGHT);

  for (let y = 0; y < IMG_HEIGHT; y++) {
    const rowOffset = y * rowBytes;
    raw[rowOffset] = 0; // Filter type 0 (None)
    for (let x = 0; x < IMG_WIDTH; x++) {
      const px = rowOffset + 1 + x * 3;
      raw[px] = R;
      raw[px + 1] = G;
      raw[px + 2] = B;
    }
  }

  // Compress with zlib deflate (required by PNG spec)
  const compressed = deflateSync(raw);

  return Buffer.concat([
    signature,
    buildPngChunk('IHDR', ihdr),
    buildPngChunk('IDAT', compressed),
    buildPngChunk('IEND', Buffer.alloc(0)),
  ]);
};

/**
 * Generate a valid 200x200px solid-purple JPEG buffer entirely in memory.
 * Uses baseline sequential JPEG (SOF0) with 4:2:0 chroma subsampling.
 *
 * For a solid-color image, every 8x8 DCT block has the same DC coefficient
 * and all AC coefficients are zero, making the Huffman-coded data tiny.
 * Standard quantization and Huffman tables from JPEG spec Annex K.
 */
export const generateTestJpeg = (): Buffer => {
  // Convert RGB to YCbCr (ITU-R BT.601)
  const yVal = Math.round(0.299 * R + 0.587 * G + 0.114 * B);
  const cbVal = Math.round(128 - 0.168736 * R - 0.331264 * G + 0.5 * B);
  const crVal = Math.round(128 + 0.5 * R - 0.418688 * G - 0.081312 * B);

  // Quantize DC coefficients: DCT of constant block = value * 8.
  // Standard luminance Q[0] = 16, chrominance Q[0] = 17.
  const yDc = Math.round((yVal * 8) / 16);
  const cbDc = Math.round(((cbVal - 128) * 8) / 17);
  const crDc = Math.round(((crVal - 128) * 8) / 17);

  // MCU count: 4:2:0 uses 16x16px MCUs. ceil(200/16) = 13 per axis.
  const mcuW = Math.ceil(IMG_WIDTH / 16);
  const mcuH = Math.ceil(IMG_HEIGHT / 16);
  const mcuCount = mcuW * mcuH;

  // Bitstream builder for Huffman-coded scan data
  const bits: number[] = [];
  const pushBits = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) {
      bits.push((value >>> i) & 1);
    }
  };

  // Encode a DC coefficient: size category -> Huffman code -> value bits
  const encodeDc = (value: number, dcTable: Map<number, { code: number; len: number }>) => {
    const absVal = Math.abs(value);
    let size = 0;
    let tmp = absVal;
    while (tmp > 0) {
      size++;
      tmp >>>= 1;
    }
    const huff = dcTable.get(size)!;
    pushBits(huff.code, huff.len);
    if (size > 0) {
      pushBits(value >= 0 ? value : (1 << size) - 1 + value, size);
    }
  };

  // Encode EOB (all 63 AC coefficients are zero for solid-color blocks)
  const encodeEob = (acTable: Map<number, { code: number; len: number }>) => {
    const huff = acTable.get(0x00)!;
    pushBits(huff.code, huff.len);
  };

  // Standard DC Huffman table — luminance (Annex K, Table K.3)
  const lumDcTable = new Map<number, { code: number; len: number }>([
    [0, { code: 0b00, len: 2 }],
    [1, { code: 0b010, len: 3 }],
    [2, { code: 0b011, len: 3 }],
    [3, { code: 0b100, len: 3 }],
    [4, { code: 0b101, len: 3 }],
    [5, { code: 0b110, len: 3 }],
    [6, { code: 0b1110, len: 4 }],
    [7, { code: 0b11110, len: 5 }],
    [8, { code: 0b111110, len: 6 }],
    [9, { code: 0b1111110, len: 7 }],
    [10, { code: 0b11111110, len: 8 }],
    [11, { code: 0b111111110, len: 9 }],
  ]);

  // Standard DC Huffman table — chrominance (Annex K, Table K.4)
  const chrDcTable = new Map<number, { code: number; len: number }>([
    [0, { code: 0b00, len: 2 }],
    [1, { code: 0b01, len: 2 }],
    [2, { code: 0b10, len: 2 }],
    [3, { code: 0b110, len: 3 }],
    [4, { code: 0b1110, len: 4 }],
    [5, { code: 0b11110, len: 5 }],
    [6, { code: 0b111110, len: 6 }],
    [7, { code: 0b1111110, len: 7 }],
    [8, { code: 0b11111110, len: 8 }],
    [9, { code: 0b111111110, len: 9 }],
    [10, { code: 0b1111111110, len: 10 }],
    [11, { code: 0b11111111110, len: 11 }],
  ]);

  // AC Huffman tables — only EOB entry needed for solid-color images
  const lumAcTable = new Map([[0x00, { code: 0b1010, len: 4 }]]);
  const chrAcTable = new Map([[0x00, { code: 0b00, len: 2 }]]);

  // Encode scan data: per MCU = 4 Y blocks + 1 Cb + 1 Cr (4:2:0 subsampling).
  // JPEG uses differential DC coding, so only the first block per component
  // has a non-zero difference.
  let prevYDc = 0;
  let prevCbDc = 0;
  let prevCrDc = 0;

  for (let mcu = 0; mcu < mcuCount; mcu++) {
    for (let block = 0; block < 4; block++) {
      encodeDc(yDc - prevYDc, lumDcTable);
      prevYDc = yDc;
      encodeEob(lumAcTable);
    }
    encodeDc(cbDc - prevCbDc, chrDcTable);
    prevCbDc = cbDc;
    encodeEob(chrAcTable);
    encodeDc(crDc - prevCrDc, chrDcTable);
    prevCrDc = crDc;
    encodeEob(chrAcTable);
  }

  // Pad to byte boundary
  while (bits.length % 8 !== 0) bits.push(1);

  // Convert to bytes with byte-stuffing (0xFF -> 0xFF 0x00)
  const scanBytes: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let b = 0; b < 8; b++) byte = (byte << 1) | (bits[i + b] || 0);
    scanBytes.push(byte);
    if (byte === 0xff) scanBytes.push(0x00);
  }

  const parts: Buffer[] = [];

  // SOI — Start of Image
  parts.push(Buffer.from([0xff, 0xd8]));

  // APP0 (JFIF header)
  parts.push(
    Buffer.from([
      0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    ]),
  );

  // DQT — Quantization tables (luminance table 0 + chrominance table 1)
  const lumQuant = Buffer.from([
    16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51,
    87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101,
    72, 92, 95, 98, 112, 100, 103, 99,
  ]);
  const chrQuant = Buffer.from([
    17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99,
    99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
    99, 99, 99, 99, 99, 99,
  ]);

  const dqtLen = 2 + 1 + 64 + 1 + 64;
  const dqt = Buffer.alloc(2 + dqtLen);
  dqt[0] = 0xff;
  dqt[1] = 0xdb;
  dqt[2] = (dqtLen >>> 8) & 0xff;
  dqt[3] = dqtLen & 0xff;
  dqt[4] = 0x00;
  lumQuant.copy(dqt, 5);
  dqt[69] = 0x01;
  chrQuant.copy(dqt, 70);
  parts.push(dqt);

  // SOF0 — Start of Frame (Baseline DCT, 4:2:0 subsampling)
  const sofH = mcuH * 16;
  const sofW = mcuW * 16;
  const sofLen = 2 + 1 + 2 + 2 + 1 + 3 * 3;
  const sof = Buffer.alloc(2 + sofLen);
  sof[0] = 0xff;
  sof[1] = 0xc0;
  sof[2] = (sofLen >>> 8) & 0xff;
  sof[3] = sofLen & 0xff;
  sof[4] = 8;
  sof[5] = (sofH >>> 8) & 0xff;
  sof[6] = sofH & 0xff;
  sof[7] = (sofW >>> 8) & 0xff;
  sof[8] = sofW & 0xff;
  sof[9] = 3;
  sof[10] = 1;
  sof[11] = 0x22;
  sof[12] = 0;
  sof[13] = 2;
  sof[14] = 0x11;
  sof[15] = 1;
  sof[16] = 3;
  sof[17] = 0x11;
  sof[18] = 1;
  parts.push(sof);

  // DHT — Huffman tables
  const buildDht = (cls: number, id: number, counts: number[], values: number[]): Buffer => {
    const tableData = Buffer.alloc(1 + 16 + values.length);
    tableData[0] = (cls << 4) | id;
    for (let i = 0; i < 16; i++) tableData[i + 1] = counts[i] || 0;
    for (let i = 0; i < values.length; i++) tableData[17 + i] = values[i];
    return tableData;
  };

  const lumDcCounts = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
  const lumDcValues = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const lumAcCounts = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
  const lumAcValues = [
    0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14,
    0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09,
    0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a,
    0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65,
    0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88,
    0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9,
    0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca,
    0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea,
    0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa,
  ];
  const chrDcCounts = [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
  const chrDcValues = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const chrAcCounts = [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77];
  const chrAcValues = [
    0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71, 0x13, 0x22, 0x32,
    0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0, 0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16,
    0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39,
    0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64,
    0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87,
    0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8,
    0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9,
    0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9,
    0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa,
  ];

  const dht0 = buildDht(0, 0, lumDcCounts, lumDcValues);
  const dht1 = buildDht(1, 0, lumAcCounts, lumAcValues);
  const dht2 = buildDht(0, 1, chrDcCounts, chrDcValues);
  const dht3 = buildDht(1, 1, chrAcCounts, chrAcValues);
  const dhtPayload = Buffer.concat([dht0, dht1, dht2, dht3]);
  const dhtSegLen = 2 + dhtPayload.length;
  const dhtHeader = Buffer.from([0xff, 0xc4, (dhtSegLen >>> 8) & 0xff, dhtSegLen & 0xff]);
  parts.push(Buffer.concat([dhtHeader, dhtPayload]));

  // SOS — Start of Scan
  const sosLen = 2 + 1 + 3 * 2 + 3;
  const sos = Buffer.alloc(2 + sosLen);
  sos[0] = 0xff;
  sos[1] = 0xda;
  sos[2] = (sosLen >>> 8) & 0xff;
  sos[3] = sosLen & 0xff;
  sos[4] = 3;
  sos[5] = 1;
  sos[6] = 0x00;
  sos[7] = 2;
  sos[8] = 0x11;
  sos[9] = 3;
  sos[10] = 0x11;
  sos[11] = 0x00;
  sos[12] = 0x3f;
  sos[13] = 0x00;
  parts.push(sos);

  // Compressed scan data
  parts.push(Buffer.from(scanBytes));

  // EOI — End of Image
  parts.push(Buffer.from([0xff, 0xd9]));

  return Buffer.concat(parts);
};

// Pre-generate both image buffers at module load time.
// They're deterministic and immutable — generate once, reuse forever.
const PNG_BUFFER = generateTestPng();
const JPEG_BUFFER = generateTestJpeg();

/** File metadata for each supported image type. */
const FILE_CONFIGS = {
  png: { name: 'test-image.png', mimeType: 'image/png', buffer: PNG_BUFFER },
  jpeg: { name: 'test-image.jpg', mimeType: 'image/jpeg', buffer: JPEG_BUFFER },
} as const;

// ============================================
// Upload tool implementation
// ============================================

/** Result type for the upload_file tool. */
export interface UploadFileResult {
  text: string;
  guidanceRequested: boolean;
  updatedSnapshot?: SnapshotResult;
}

/**
 * Execute the "upload_file" tool — upload a generated test image to a file input.
 *
 * Targeting strategy (tried in order):
 * 1. Ref-based: resolve ref from the snapshot's refMap -> locator -> setInputFiles
 * 2. Selector-based: use the provided CSS selector to find the file input
 * 3. Auto-detect: find the first <input type="file"> on the page
 *
 * Falls back to Playwright's filechooser event if the target element is not
 * directly a file input (e.g., a styled button that programmatically opens the picker).
 */
export async function executeUploadFile(
  page: Page,
  toolInput: Record<string, unknown>,
  refMap: Map<string, RefEntry>,
  vlog: VLog,
): Promise<UploadFileResult> {
  const ref = toolInput.ref as string | undefined;
  const selector = toolInput.selector as string | undefined;
  const fileType = ((toolInput.file_type as string) || 'png').toLowerCase() as 'png' | 'jpeg';

  if (fileType !== 'png' && fileType !== 'jpeg') {
    return { text: 'Error: file_type must be "png" or "jpeg"', guidanceRequested: false };
  }

  const fileConfig = FILE_CONFIGS[fileType];
  let updatedSnapshot: SnapshotResult | undefined;
  let activeRefMap = refMap;

  // --- Stale ref recovery ---
  if (ref && !refMap.has(ref)) {
    vlog.log('  [upload_file] REF_STALE_REFRESH ref=' + ref + ' — not in current refMap, taking fresh snapshot');
    try {
      const freshSnapshot = await extractDOM(page);
      updatedSnapshot = freshSnapshot;
      activeRefMap = freshSnapshot.refs;
      vlog.log('  [upload_file] Fresh snapshot: ' + freshSnapshot.refs.size + ' refs, hash=' + freshSnapshot.hash);
    } catch (err: any) {
      vlog.log('  [upload_file] REF_STALE_REFRESH failed: ' + err.message);
    }
  }

  try {
    // --- Strategy 1: Ref-based targeting ---
    if (ref && activeRefMap.has(ref)) {
      const entry = activeRefMap.get(ref)!;
      vlog.log('  [upload_file] ref ' + ref + ' -> ' + entry.role + ' "' + entry.name + '" (nth=' + entry.nth + ')');
      const locator = page.getByRole(entry.role as any, { name: entry.name, exact: false }).nth(entry.nth);

      if ((await locator.count()) > 0) {
        const isFileInput = await locator.evaluate(
          (el) => el.tagName.toLowerCase() === 'input' && (el as any).type?.toLowerCase() === 'file',
        );

        if (isFileInput) {
          await locator.setInputFiles({
            name: fileConfig.name,
            mimeType: fileConfig.mimeType,
            buffer: fileConfig.buffer,
          });
          vlog.log('  [upload_file] Direct setInputFiles on ref ' + ref);
          return {
            text: 'Uploaded ' + fileConfig.name + ' (' + fileType.toUpperCase() + ', 200x200px) via ref ' + ref + '.',
            guidanceRequested: false,
            updatedSnapshot,
          };
        }

        // Not a file input — try the filechooser event fallback
        return await uploadViaFileChooser(page, locator, fileConfig, 'ref ' + ref, vlog, updatedSnapshot);
      }
    }

    // --- Strategy 2: CSS selector targeting ---
    if (selector) {
      vlog.log('  [upload_file] selector-based: "' + selector + '"');
      const locator = page.locator(selector).first();

      if ((await locator.count()) > 0) {
        const isFileInput = await locator.evaluate(
          (el) => el.tagName.toLowerCase() === 'input' && (el as any).type?.toLowerCase() === 'file',
        );

        if (isFileInput) {
          await locator.setInputFiles({
            name: fileConfig.name,
            mimeType: fileConfig.mimeType,
            buffer: fileConfig.buffer,
          });
          vlog.log('  [upload_file] Direct setInputFiles on selector "' + selector + '"');
          return {
            text:
              'Uploaded ' +
              fileConfig.name +
              ' (' +
              fileType.toUpperCase() +
              ', 200x200px) via selector "' +
              selector +
              '".',
            guidanceRequested: false,
            updatedSnapshot,
          };
        }

        return await uploadViaFileChooser(
          page,
          locator,
          fileConfig,
          'selector "' + selector + '"',
          vlog,
          updatedSnapshot,
        );
      }
    }

    // --- Strategy 3: Auto-detect the first file input on the page ---
    vlog.log('  [upload_file] Auto-detecting file input on page');
    const fileInput = page.locator('input[type="file"]').first();

    if ((await fileInput.count()) > 0) {
      await fileInput.setInputFiles({
        name: fileConfig.name,
        mimeType: fileConfig.mimeType,
        buffer: fileConfig.buffer,
      });
      vlog.log('  [upload_file] Direct setInputFiles on auto-detected input[type=file]');
      return {
        text:
          'Uploaded ' + fileConfig.name + ' (' + fileType.toUpperCase() + ', 200x200px) to first file input on page.',
        guidanceRequested: false,
        updatedSnapshot,
      };
    }

    return {
      text:
        'Could not find a file input element on the page. ' +
        'Try using a CSS selector or ref to target the upload area.',
      guidanceRequested: false,
      updatedSnapshot,
    };
  } catch (err: any) {
    vlog.log('  [upload_file] Error: ' + err.message);
    return {
      text: 'Upload failed: ' + err.message,
      guidanceRequested: false,
      updatedSnapshot,
    };
  }
}

/**
 * Upload via the filechooser event — for styled upload buttons that aren't
 * directly file inputs. Clicks the element and intercepts Playwright's
 * filechooser event to set the file on the hidden input.
 */
async function uploadViaFileChooser(
  page: Page,
  locator: ReturnType<Page['locator']>,
  fileConfig: (typeof FILE_CONFIGS)[keyof typeof FILE_CONFIGS],
  targetDescription: string,
  vlog: VLog,
  updatedSnapshot?: SnapshotResult,
): Promise<UploadFileResult> {
  vlog.log('  [upload_file] Element at ' + targetDescription + ' is not a file input — trying filechooser event');

  try {
    // Race: click the element and wait for the filechooser event simultaneously.
    // Playwright intercepts the native file picker dialog when it opens.
    const [fileChooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 3000 }), locator.click()]);

    await fileChooser.setFiles({
      name: fileConfig.name,
      mimeType: fileConfig.mimeType,
      buffer: fileConfig.buffer,
    });
    vlog.log('  [upload_file] Uploaded via filechooser event on ' + targetDescription);

    const typeLabel = fileConfig.mimeType.split('/')[1].toUpperCase();
    return {
      text:
        'Uploaded ' + fileConfig.name + ' (' + typeLabel + ', 200x200px) via filechooser on ' + targetDescription + '.',
      guidanceRequested: false,
      updatedSnapshot,
    };
  } catch {
    return {
      text:
        'Element at ' +
        targetDescription +
        ' exists but did not trigger a file picker. Try targeting the actual <input type="file"> element instead.',
      guidanceRequested: false,
      updatedSnapshot,
    };
  }
}
