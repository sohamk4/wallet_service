import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { DatabaseService } from '../database/database.service';

@Injectable()
export class AuthService {
  constructor(private readonly database: DatabaseService, private readonly jwt: JwtService) {}
  listUsers() {
    return this.database.db
      .prepare('SELECT id, name, email, created_at AS createdAt FROM users ORDER BY id')
      .all();
  }
  register(name: string, email: string, password: string) {
    const hash = bcrypt.hashSync(password, 12);
    try {
      const insert = this.database.db.transaction(() => {
        const result = this.database.db.prepare('INSERT INTO users(name,email,password_hash) VALUES(?,?,?)').run(name.trim(), email.trim().toLowerCase(), hash);
        const userId = Number(result.lastInsertRowid);
        const account = this.database.db.prepare('INSERT INTO user_accounts(user_id) VALUES(?)').run(userId);
        return { user: { id: userId, name: name.trim(), email: email.trim().toLowerCase() }, account: { id: Number(account.lastInsertRowid), balancePaise: 0 } };
      });
      return insert.immediate();
    } catch (error) {
      if ((error as Error).message.includes('UNIQUE')) throw new ConflictException('Email is already registered');
      throw error;
    }
  }
  login(email: string, password: string) {
    const user = this.database.db.prepare('SELECT id,password_hash FROM users WHERE email=?').get(email.trim().toLowerCase()) as { id: number; password_hash: string } | undefined;
    if (!user || !bcrypt.compareSync(password, user.password_hash)) throw new UnauthorizedException('Invalid email or password');
    const accessToken = this.jwt.sign({ sub: user.id });
    return { accessToken, tokenType: 'Bearer', expiresIn: process.env.JWT_EXPIRES_IN || '1h' };
  }
}
