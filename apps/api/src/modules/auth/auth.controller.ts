import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import { AuthGuard, Who } from '../../common/auth.guard';
import { RateLimit, RateLimitGuard } from '../../common/rate-limit/rate-limit.guard';
import type { Identity } from '../../common/rate-limit/policies';
import { AuthService } from './auth.service';
import { LoginDto, RefreshDto, RegisterDto, SessionDto, TokensDto, UserDto } from './dto/auth.dto';

@Controller()
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('auth/register')
  @UseGuards(RateLimitGuard)
  @RateLimit('register')
  @ZodResponse({ status: 201, type: SessionDto })
  register(@Body() body: RegisterDto) {
    return this.auth.register(body);
  }

  @Post('auth/login')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit('login')
  @ZodResponse({ status: 200, type: SessionDto })
  login(@Body() body: LoginDto) {
    return this.auth.login(body);
  }

  @Post('auth/refresh')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit('refresh')
  @ZodResponse({ status: 200, type: TokensDto })
  refresh(@Body() body: RefreshDto) {
    return this.auth.refresh(body);
  }

  @Post('auth/logout')
  @HttpCode(204)
  @UseGuards(RateLimitGuard)
  @RateLimit('refresh')
  logout(@Body() body: RefreshDto): Promise<void> {
    return this.auth.logout(body);
  }

  @Get('me')
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @ZodResponse({ status: 200, type: UserDto })
  me(@Who() who: Identity) {
    return this.auth.me(who.userId);
  }
}
