// The OpenAPI document, built from the controllers and the shared zod schemas.
import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import { cleanupOpenApiDoc } from 'nestjs-zod';
import { z } from 'zod';
import { errorResponseSchema } from '@kitty/shared/errors/codes';

const ERROR_STATUSES: Record<string, string> = {
  '400': 'Malformed or invalid input',
  '401': 'Missing, invalid or expired credentials',
  '403': 'Not allowed, or access to the group was revoked',
  '404': 'Not found',
  '409': 'Conflicts with the current state',
  '413': 'Body too large',
  '415': 'Body is not application/json',
  '429': 'Rate limited, see Retry-After',
  '500': 'Unexpected server error (never carries internals)',
};

type Operation = { responses: Record<string, unknown> };

export const buildOpenApi = (app: INestApplication): OpenAPIObject => {
  const config = new DocumentBuilder()
    .setTitle('Kitty API')
    .setVersion('1')
    .addBearerAuth()
    .build();
  const document = cleanupOpenApiDoc(
    SwaggerModule.createDocument(app, config, {
      operationIdFactory: (controller, method) =>
        `${controller.replace('Controller', '').toLowerCase()}_${method}`,
    }),
  );
  const schema = z.toJSONSchema(errorResponseSchema, { target: 'openapi-3.0' });
  const content = {
    'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } },
  };
  const components = (document.components ??= {});
  components.schemas = { ...components.schemas, ErrorResponse: schema as object };
  for (const path of Object.values(document.paths)) {
    for (const operation of Object.values(path as Record<string, Operation>)) {
      for (const [status, description] of Object.entries(ERROR_STATUSES)) {
        operation.responses[status] ??= { description, content };
      }
    }
  }
  return document;
};
