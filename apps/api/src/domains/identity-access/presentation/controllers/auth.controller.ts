import { Body, Controller, Post, UseGuards, Request } from '@nestjs/common';
import { AuthService } from '../../application/auth/auth.service';
import { SignupDto } from '../dto/auth/signup.dto';
import { LoginDto } from '../dto/auth/login.dto';
import { VerifyEmailDto } from '../dto/auth/verify-email.dto';
import { ResendVerificationDto } from '../dto/auth/resend-verification.dto';
import { RequestPasswordResetDto } from '../dto/auth/request-password-reset.dto';
import { ResetPasswordDto } from '../dto/auth/reset-password.dto';
import { JwtAuthGuard } from '../../../../platform/auth/jwt-auth.guard';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

@Throttle({ default: { limit: 10, ttl: 60_000 } })
@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('signup')
  @ApiOperation({
    summary: 'Create an account',
    description: 'Creates a personal account or accepts a company invitation.',
  })
  signup(@Body() dto: SignupDto) {
    return this.authService.signup(dto);
  }

  @Post('login')
  @ApiOperation({
    summary: 'Sign in',
    description: 'Returns an access token and the authenticated user profile.',
  })
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }

  @Post('verify-email')
  verifyEmail(@Body() dto: VerifyEmailDto) {
    return this.authService.verifyEmail(dto.token);
  }

  @Post('resend-verification')
  resendVerification(@Body() dto: ResendVerificationDto) {
    return this.authService.resendVerification(dto.email, dto.publicResultId);
  }

  @Post('request-password-reset')
  requestPasswordReset(@Body() dto: RequestPasswordResetDto) {
    return this.authService.requestPasswordReset(dto.email);
  }

  @Post('reset-password')
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto.token, dto.password);
  }

  @UseGuards(JwtAuthGuard)
  @Post('accept-invitation')
  @ApiBearerAuth('bearerAuth')
  @ApiOperation({
    summary: 'Accept an invitation',
    description: 'Adds the authenticated user to the invited workspace.',
  })
  acceptInvitation(@Body('token') token: string, @Request() req) {
    return this.authService.acceptInvitation(token, req.user);
  }
}
