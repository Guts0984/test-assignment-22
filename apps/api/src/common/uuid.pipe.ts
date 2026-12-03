import { Injectable, type PipeTransform } from '@nestjs/common';
import { z } from 'zod';
import { apiError } from './errors';

const schema = z.uuid();

@Injectable()
export class UuidPipe implements PipeTransform {
  transform(value: unknown): string {
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      throw apiError('VALIDATION_FAILED', [{ path: 'id', issue: 'invalid_uuid' }]);
    }
    return parsed.data.toLowerCase();
  }
}
