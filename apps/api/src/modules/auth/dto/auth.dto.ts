import { createZodDto } from 'nestjs-zod';
import {
  loginSchema,
  refreshSchema,
  registerSchema,
  sessionSchema,
  tokensSchema,
  userSchema,
} from '@kitty/shared/schemas/api';

export class RegisterDto extends createZodDto(registerSchema) {}
export class LoginDto extends createZodDto(loginSchema) {}
export class RefreshDto extends createZodDto(refreshSchema) {}
export class SessionDto extends createZodDto(sessionSchema) {}
export class TokensDto extends createZodDto(tokensSchema) {}
export class UserDto extends createZodDto(userSchema) {}
