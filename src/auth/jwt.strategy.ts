import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(config: ConfigService) { super({ jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(), ignoreExpiration: false, secretOrKey: config.get('JWT_SECRET') || process.env.JWT_SECRET || 'development-only-change-me' }); }
  validate(payload: { sub?: number }): { id: number } { if (!Number.isSafeInteger(payload.sub) || Number(payload.sub) <= 0) throw new UnauthorizedException(); return { id: Number(payload.sub) }; }
}
