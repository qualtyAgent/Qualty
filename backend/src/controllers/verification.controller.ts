import { isIP } from 'node:net';

import { BadRequestException, Controller, Get, Param, Post, Query, Res } from '@nestjs/common';
import { Response } from 'express';

import { VerificationPipelineService } from '../services/verification-pipeline.service';
import { VerificationPipelineResult, VerificationStatusResponse } from '../types/verification-pipeline';
import { withSse } from '../utils/sse';
import { VerificationPipelineParamsDto } from '../validators/verification-pipeline.dto';

// SSE result type — either the pipeline result or an error
type VerificationSseResult = VerificationPipelineResult | { error: string };

const IMAGE_PROXY_TIMEOUT_MS = 8000;
const IMAGE_PROXY_MAX_BYTES = 6 * 1024 * 1024;
const IMAGE_PROXY_CACHE_SECONDS = 300;

const isPrivateIpv4 = (ip: string): boolean => {
  const parts = ip.split('.').map((part) => Number.parseInt(part, 10));
  if (parts.length !== 4 || parts.some((part) => Number.isNaN(part))) return true;
  if (parts[0] === 10) return true;
  if (parts[0] === 127) return true;
  if (parts[0] === 169 && parts[1] === 254) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  return false;
};

const isPrivateIpv6 = (ip: string): boolean => {
  const value = ip.toLowerCase();
  if (value === '::1') return true;
  if (value.startsWith('fc') || value.startsWith('fd')) return true;
  if (value.startsWith('fe80:')) return true;
  return false;
};

const isBlockedHost = (hostname: string): boolean => {
  const host = hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;

  const version = isIP(host);
  if (version === 4) return isPrivateIpv4(host);
  if (version === 6) return isPrivateIpv6(host);

  return false;
};

/**
 * REST + SSE endpoints for the verification pipeline.
 *
 * - `POST :address` — SSE endpoint, runs stages 1+2 and enqueues stage 3
 * - `GET :address/status` — polling endpoint for the verify page lifecycle
 */
@Controller('verifications')
export class VerificationController {
  constructor(private readonly pipelineService: VerificationPipelineService) {}

  /**
   * `GET /api/v1/verifications/image-proxy?url=<image-url>`
   *
   * Browser-safe image fetch endpoint used by frontend PNG export when direct
   * cross-origin image fetch fails due CORS restrictions.
   */
  @Get('image-proxy')
  async proxyImage(@Query('url') rawUrl: string | undefined, @Res() res: Response): Promise<void> {
    if (!rawUrl) {
      throw new BadRequestException('Missing image URL');
    }

    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new BadRequestException('Invalid image URL');
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new BadRequestException('Only http/https image URLs are supported');
    }
    if (isBlockedHost(parsed.hostname)) {
      throw new BadRequestException('Blocked image host');
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), IMAGE_PROXY_TIMEOUT_MS);

    try {
      const upstream = await fetch(parsed.toString(), {
        redirect: 'follow',
        signal: controller.signal,
      });

      if (!upstream.ok) {
        throw new BadRequestException(`Image fetch failed with status ${upstream.status}`);
      }

      const contentType = upstream.headers.get('content-type') ?? '';
      const normalizedType = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
      if (!normalizedType.startsWith('image/')) {
        throw new BadRequestException('URL did not return an image');
      }

      const buffer = Buffer.from(await upstream.arrayBuffer());
      if (buffer.byteLength === 0) {
        throw new BadRequestException('Image response was empty');
      }
      if (buffer.byteLength > IMAGE_PROXY_MAX_BYTES) {
        throw new BadRequestException('Image is too large');
      }

      const upstreamCache = upstream.headers.get('cache-control');
      res.setHeader('Content-Type', normalizedType || 'image/png');
      res.setHeader('Cache-Control', upstreamCache ?? `public, max-age=${IMAGE_PROXY_CACHE_SECONDS}`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.status(200).send(buffer);
    } catch (error: unknown) {
      if (error instanceof BadRequestException) {
        throw error;
      }

      throw new BadRequestException('Failed to fetch image');
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * `POST /api/v1/verifications/:address?force=true`
   *
   * Runs stages 1+2 of the verification pipeline (token metadata + claim
   * extraction), then enqueues stage 3 (browser verification) as a BullMQ job.
   * Streams progress logs via SSE and sends the final result at the end.
   *
   * The `force` query param skips the "already verified" cache check and
   * re-enqueues stage 3. Stages 1+2 always serve from cache when available.
   */
  @Post(':address')
  async runPipeline(
    @Param() params: VerificationPipelineParamsDto,
    @Query('force') force: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    // Query params come as strings — treat "true" as force rescan
    const forceRescan = force === 'true';

    await withSse<VerificationSseResult>(res, async ({ sendLog, sendResult }) => {
      const result = await this.pipelineService.run(params.address, forceRescan, sendLog);
      sendResult(result);
    });
  }

  /**
   * `GET /api/v1/verifications/:address/status`
   *
   * Returns the current verification lifecycle state for a token.
   * The frontend polls this to decide what to render on `/verify/:address`.
   */
  @Get(':address/status')
  async getStatus(@Param() params: VerificationPipelineParamsDto): Promise<VerificationStatusResponse> {
    return this.pipelineService.getStatus(params.address);
  }
}
