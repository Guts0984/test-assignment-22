import { Controller, Get } from '@nestjs/common';
import { healthy, type Health } from '@kitty/shared/health/health';

@Controller('health')
export class HealthController {
  @Get()
  get(): Health {
    return healthy('api');
  }
}
