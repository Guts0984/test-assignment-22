import { Body, Controller, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import type { Request } from 'express';
import { createZodDto, ZodResponse } from 'nestjs-zod';
import {
  receiptCreateSchema,
  receiptUploadSchema,
  receiptUrlSchema,
} from '@kitty/shared/schemas/api';
import { AuthGuard, Who } from '../../common/auth.guard';
import { RateLimit, RateLimitGuard } from '../../common/rate-limit/rate-limit.guard';
import type { Identity } from '../../common/rate-limit/policies';
import { UuidPipe } from '../../common/uuid.pipe';
import { GroupMemberGuard } from '../groups/member.guard';
import { ReceiptsService } from './receipts.service';

export class ReceiptCreateDto extends createZodDto(receiptCreateSchema) {}
export class ReceiptUploadDto extends createZodDto(receiptUploadSchema) {}
export class ReceiptUrlDto extends createZodDto(receiptUrlSchema) {}

const hostOf = (req: Request): string => req.headers.host ?? '';

@Controller('groups/:groupId/receipts')
@ApiBearerAuth()
@UseGuards(AuthGuard, RateLimitGuard, GroupMemberGuard)
export class ReceiptsController {
  constructor(private readonly receipts: ReceiptsService) {}

  @Post()
  @HttpCode(200)
  @RateLimit('upload')
  @ZodResponse({ status: 200, type: ReceiptUploadDto })
  create(
    @Param('groupId', UuidPipe) groupId: string,
    @Who() who: Identity,
    @Body() body: ReceiptCreateDto,
    @Req() req: Request,
  ) {
    return this.receipts.create(groupId, who.userId, body.id, hostOf(req));
  }

  @Post(':receiptId/uploaded')
  @HttpCode(204)
  @RateLimit('upload')
  uploaded(
    @Param('groupId', UuidPipe) groupId: string,
    @Param('receiptId', UuidPipe) receiptId: string,
  ) {
    return this.receipts.uploaded(groupId, receiptId);
  }

  @Get(':receiptId/url')
  @RateLimit('upload')
  @ZodResponse({ status: 200, type: ReceiptUrlDto })
  url(
    @Param('groupId', UuidPipe) groupId: string,
    @Param('receiptId', UuidPipe) receiptId: string,
    @Req() req: Request,
  ) {
    return this.receipts.url(groupId, receiptId, hostOf(req));
  }
}
