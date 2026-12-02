import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthService } from './auth.service';
import { LoginDto, RegisterDto } from './dto';
@ApiTags('Authentication')
@Controller('api/auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}
  @Post('register') @ApiOperation({ summary: 'Register user and create wallet' }) register(@Body() body: RegisterDto) { return this.auth.register(body.name, body.email, body.password); }
  @Post('login') @HttpCode(200) login(@Body() body: LoginDto) { return this.auth.login(body.email, body.password); }
}
