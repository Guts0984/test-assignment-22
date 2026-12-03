import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { createZodDto, ZodResponse } from 'nestjs-zod';
import {
  pullRequestSchema,
  pullResponseSchema,
  pushRequestSchema,
  pushResponseSchema,
} from '@kitty/shared/sync/protocol';
import { AuthGuard, Who } from '../../common/auth.guard';
import { RateLimit, RateLimitGuard } from '../../common/rate-limit/rate-limit.guard';
import type { Identity } from '../../common/rate-limit/policies';
import { SyncService } from './sync.service';

export class PushRequestDto extends createZodDto(pushRequestSchema) {}
export class PushResponseDto extends createZodDto(pushResponseSchema) {}
export class PullRequestDto extends createZodDto(pullRequestSchema) {}
export class PullResponseDto extends createZodDto(pullResponseSchema) {}

@Controller('sync')
@ApiBearerAuth()
@UseGuards(AuthGuard, RateLimitGuard)
export class SyncController {
  constructor(private readonly sync: SyncService) {}

  @Post('push')
  @HttpCode(200)
  @RateLimit('sync')
  @ZodResponse({ status: 200, type: PushResponseDto })
  push(@Who() who: Identity, @Body() body: PushRequestDto) {
    return this.sync.push(who, body.mutations);
  }

  @Post('pull')
  @HttpCode(200)
  @RateLimit('sync')
  @ZodResponse({ status: 200, type: PullResponseDto })
  pull(@Who() who: Identity, @Body() body: PullRequestDto) {
    return this.sync.pull(who, body.cursors);
  }
}
