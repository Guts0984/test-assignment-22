import { Body, Controller, HttpCode, Inject, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { deviceUpdateSchema } from '@kitty/shared/schemas/api';
import { AuthGuard, Who } from '../../common/auth.guard';
import { apiError } from '../../common/errors';
import type { Identity } from '../../common/rate-limit/policies';
import { CORE, type Core } from '../../infra/core';

export class DeviceUpdateDto extends createZodDto(deviceUpdateSchema) {}

@Controller('devices')
@ApiBearerAuth()
@UseGuards(AuthGuard)
export class DevicesController {
  constructor(@Inject(CORE) private readonly core: Core) {}

  /** Registers the push token of the signed-in installation. */
  @Put('current')
  @HttpCode(204)
  async update(@Who() who: Identity, @Body() body: DeviceUpdateDto): Promise<void> {
    // Only a live, signed-in device of this user: after logout this matches nothing.
    const { count } = await this.core.db.device.updateMany({
      where: { id: who.deviceId, userId: who.userId, revokedAt: null },
      data: { pushToken: body.pushToken, platform: body.platform },
    });
    if (count === 0) throw apiError('UNAUTHORIZED');
  }
}
