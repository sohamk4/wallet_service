import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../database/database.service';

export interface IssuedKey {
  idempotencyKey: string;
  issuedAt: string;
  expiresInSeconds: number;
}


@Injectable()
export class IdempotencyService {
    private readonly ttlSeconds: number;
  
    constructor(
      private readonly database: DatabaseService,
      config: ConfigService,
    ) {
      this.ttlSeconds = Math.max(60, Number(config.get('IDEMPOTENCY_TTL_SECONDS') ?? 86_400));
    }
 
    // Issue a fresh key, persist it scoped to the caller
    issue(userId: number): IssuedKey {
      const key = randomUUID();
      const expiresAt = new Date(Date.now() + this.ttlSeconds * 1000)
        .toISOString()
        .replace('T', ' ')
        .replace('Z', '');
  
      this.database.db
        .prepare(
          `INSERT INTO issued_idempotency_keys(key, user_id, expires_at)
           VALUES(?, ?, ?)`,
        )
        .run(key, userId, expiresAt);
  
      return {
        idempotencyKey: key,
        issuedAt: new Date().toISOString(),
        expiresInSeconds: this.ttlSeconds,
      };
    }

  
    // Call INSIDE the same BEGIN IMMEDIATE transaction that inserts the
    // transaction row, so the "mark used" and the "insert tx" commit together.
    consume(userId: number, key: string, txId: number | bigint): void {
      const updated = this.database.db.prepare(
        `UPDATE issued_idempotency_keys
            SET used_at = datetime('now'), used_tx_id = ?
          WHERE key = ? AND user_id = ? AND used_at IS NULL`,
      ).run(txId, key, userId);
      if (updated.changes !== 1) throw new BadRequestException('Idempotency-Key already used');
    }

    /** Purge expired keys. Run on a schedule (see below). */
    purgeExpired(): number {
      const result = this.database.db
        .prepare(`DELETE FROM issued_idempotency_keys WHERE expires_at < datetime('now')`)
        .run();
      return Number(result.changes);
    }
  
    assertIssuable(userId: number, key: string): void {
      const row = this.database.db.prepare(
        `SELECT user_id, expires_at, used_at FROM issued_idempotency_keys WHERE key = ?`,
      ).get(key) as { user_id: number; expires_at: string; used_at: string | null } | undefined;
    
      if (!row || row.user_id !== userId) throw new BadRequestException('Unknown Idempotency-Key');
      if (row.used_at !== null) throw new BadRequestException('Idempotency-Key already used');
      const expired = this.database.db.prepare(
        `SELECT 1 AS x WHERE datetime('now') >= ?`,
      ).get(row.expires_at) as { x: number } | undefined;
      if (expired) throw new BadRequestException('Idempotency-Key expired');
    }
}