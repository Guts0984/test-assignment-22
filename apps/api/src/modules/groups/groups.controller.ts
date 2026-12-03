import { Body, Controller, Delete, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { createZodDto, ZodResponse } from 'nestjs-zod';
import { createGroupSchema, groupListSchema, groupSchema } from '@kitty/shared/schemas/api';
import { AuthGuard, Who } from '../../common/auth.guard';
import type { Identity } from '../../common/rate-limit/policies';
import { UuidPipe } from '../../common/uuid.pipe';
import { GroupsService } from './groups.service';
import { GroupMemberGuard } from './member.guard';

export class CreateGroupDto extends createZodDto(createGroupSchema) {}
export class GroupDto extends createZodDto(groupSchema) {}
export class GroupListDto extends createZodDto(groupListSchema) {}

@Controller('groups')
@ApiBearerAuth()
@UseGuards(AuthGuard)
export class GroupsController {
  constructor(private readonly groups: GroupsService) {}

  @Get()
  @ZodResponse({ status: 200, type: GroupListDto })
  list(@Who() who: Identity) {
    return this.groups.list(who.userId);
  }

  @Post()
  @ZodResponse({ status: 201, type: GroupDto })
  create(@Who() who: Identity, @Body() body: CreateGroupDto) {
    return this.groups.create(who.userId, body);
  }

  @Get(':groupId')
  @UseGuards(GroupMemberGuard)
  @ZodResponse({ status: 200, type: GroupDto })
  get(@Param('groupId', UuidPipe) groupId: string) {
    return this.groups.get(groupId);
  }

  @Delete(':groupId/members/:userId')
  @HttpCode(204)
  @UseGuards(GroupMemberGuard)
  removeMember(
    @Who() who: Identity,
    @Param('groupId', UuidPipe) groupId: string,
    @Param('userId', UuidPipe) userId: string,
  ): Promise<void> {
    return this.groups.removeMember(groupId, who.userId, userId);
  }
}
