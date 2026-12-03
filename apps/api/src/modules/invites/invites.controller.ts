import {
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeController } from '@nestjs/swagger';
import { createZodDto, ZodResponse } from 'nestjs-zod';
import {
  groupSchema,
  inviteCodeSchema,
  invitePreviewSchema,
  inviteSchema,
} from '@kitty/shared/schemas/api';
import { AuthGuard, Who } from '../../common/auth.guard';
import { apiError } from '../../common/errors';
import { RateLimit, RateLimitGuard } from '../../common/rate-limit/rate-limit.guard';
import type { Identity } from '../../common/rate-limit/policies';
import { UuidPipe } from '../../common/uuid.pipe';
import { CORE, type Core } from '../../infra/core';
import { GroupsService } from '../groups/groups.service';
import { GroupMemberGuard } from '../groups/member.guard';
import { invitePage } from './domain/page';
import { InvitesService } from './invites.service';

export class InviteDto extends createZodDto(inviteSchema) {}
export class InvitePreviewDto extends createZodDto(invitePreviewSchema) {}
export class JoinedGroupDto extends createZodDto(groupSchema) {}

const parseCode = (value: string): string => {
  const parsed = inviteCodeSchema.safeParse(value);
  if (!parsed.success) throw apiError('INVITE_INVALID');
  return parsed.data;
};

@Controller()
@ApiBearerAuth()
@UseGuards(AuthGuard)
export class InvitesController {
  constructor(
    private readonly invites: InvitesService,
    private readonly groups: GroupsService,
  ) {}

  @Post('groups/:groupId/invites')
  @UseGuards(GroupMemberGuard)
  @ZodResponse({ status: 201, type: InviteDto })
  create(@Who() who: Identity, @Param('groupId', UuidPipe) groupId: string) {
    return this.invites.create(groupId, who.userId);
  }

  @Delete('groups/:groupId/invites')
  @HttpCode(204)
  @UseGuards(GroupMemberGuard)
  revoke(@Who() who: Identity, @Param('groupId', UuidPipe) groupId: string): Promise<void> {
    return this.invites.revokeAll(groupId, who.userId);
  }

  @Get('invites/:code')
  @UseGuards(RateLimitGuard)
  @RateLimit('invite')
  @ZodResponse({ status: 200, type: InvitePreviewDto })
  preview(@Who() who: Identity, @Param('code') code: string) {
    return this.invites.preview(parseCode(code), who.userId);
  }

  @Post('invites/:code/accept')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit('invite')
  @ZodResponse({ status: 200, type: JoinedGroupDto })
  async accept(@Who() who: Identity, @Param('code') code: string) {
    return this.groups.get(await this.invites.accept(parseCode(code), who.userId));
  }
}

/** Public web pages for people without the app, and the files that verify app links. */
@Controller()
@ApiExcludeController()
export class InvitePagesController {
  constructor(@Inject(CORE) private readonly core: Core) {}

  @Get('i/:code')
  @UseGuards(RateLimitGuard)
  @RateLimit('invite')
  @Header('content-type', 'text/html; charset=utf-8')
  @Header('referrer-policy', 'no-referrer')
  page(@Param('code') code: string): string {
    const parsed = inviteCodeSchema.safeParse(code);
    return invitePage(parsed.success ? parsed.data : undefined);
  }

  @Get('.well-known/assetlinks.json')
  assetLinks() {
    return [
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'dev.kitty.app',
          sha256_cert_fingerprints: [this.core.env.ANDROID_CERT_SHA256].filter(Boolean),
        },
      },
    ];
  }

  @Get('.well-known/apple-app-site-association')
  appleAssociation() {
    return {
      applinks: {
        details: [{ appIDs: [this.core.env.IOS_APP_ID], components: [{ '/': '/i/*' }] }],
      },
    };
  }
}
