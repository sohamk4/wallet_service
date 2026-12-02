import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DatabaseService } from '../database/database.service';
import { TransactionDto, TransactionRow } from './dto';
import { IdempotencyService } from './idempotency.service';

@Injectable()
export class WalletService {
  DUPLICATE_WINDOW_SECONDS = 10;
  constructor(private readonly database: DatabaseService,private readonly idempotency:IdempotencyService) {}
  private hash(value: unknown): string { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }
  private account(id: number): { id: number; user_id: number; balance: number } {
    const account = this.database.db.prepare('SELECT id,user_id,balance FROM user_accounts WHERE id=?').get(id) as { id: number; user_id: number; balance: number } | undefined;
    if (!account) throw new NotFoundException('Account not found'); return account;
  }
  private authorize(account: { user_id: number }, userId: number): void { if (account.user_id !== userId) throw new ForbiddenException('You do not have access to this account'); }
  private prior(key: string, hash: string):  Omit<TransactionDto, 'replayed'> | undefined {
    const row = this.database.db.prepare('SELECT id,request_hash AS requestHash,type,from_account_id AS fromAccountId,to_account_id AS toAccountId,amount,status,created_at AS createdAt FROM transactions WHERE idempotency_key=?').get(key) as  (Omit<TransactionDto, 'replayed'> & { requestHash: string }) | undefined;
    if (!row) return undefined;
    if (row.requestHash !== hash) throw new BadRequestException('Idempotency key was already used for a different request');
    const { requestHash: _requestHash, ...transaction } = row;
    return transaction;
  }

  private requireKey(keyHeader?: string): string {
    if (!keyHeader) throw new BadRequestException('Idempotency-Key header is required');
    if (keyHeader.length < 16 || keyHeader.length > 128)
      throw new BadRequestException('Idempotency-Key must be 16–128 characters');
    if (!/^[A-Za-z0-9_-]+$/.test(keyHeader))
      throw new BadRequestException('Idempotency-Key must be URL-safe');
    return keyHeader;
  }
  
  deposit(userId: number, accountId: number, amount: number, keyHeader?: string):TransactionDto  {
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new BadRequestException('Amount must be a positive safe integer in paise');
    const key =  this.requireKey(keyHeader), hash = this.hash({ type: 'DEPOSIT', accountId, amount });
    try {
      return this.database.db.transaction(() => {
        const account = this.account(accountId); this.authorize(account, userId);
        const existing = this.prior(key, hash); if (existing) return { ...existing, replayed: true };
        this.idempotency.assertIssuable(userId, key);
        const dup = this.recentDuplicate({ type: 'DEPOSIT', toAccountId: accountId, amount });
        if (dup){
          this.idempotency.consume(userId, key, dup.id); 
          return { ...dup, replayed: true };
        }
        const credit = this.database.db.prepare('UPDATE user_accounts SET balance=balance+?,updated_at=datetime(\'now\') WHERE id=? AND balance<=?').run(amount, accountId, Number.MAX_SAFE_INTEGER - amount);
        if (credit.changes !== 1) throw new ConflictException('Balance exceeds the supported safe integer range');
        const tx = this.database.db.prepare("INSERT INTO transactions(idempotency_key,request_hash,type,to_account_id,amount,status) VALUES(?,?,'DEPOSIT',?,?,'SUCCESS')").run(key, hash, accountId, amount);
        this.idempotency.consume(userId, key, tx.lastInsertRowid);
        return { ...(this.database.db.prepare('SELECT id,type,from_account_id AS fromAccountId,to_account_id AS toAccountId,amount,status,created_at AS createdAt FROM transactions WHERE id=?').get(tx.lastInsertRowid) as Omit<TransactionDto, 'replayed'>), replayed: false };
      }).immediate();
    } catch (error) { if ((error as Error).message.includes('UNIQUE')) { const existing = this.prior(key, hash); if (existing) return { ...existing, replayed: true }; } throw error; }
  }

  transfer(userId: number, fromId: number, toId: number, amount: number, keyHeader?: string):TransactionDto  {
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new BadRequestException('Amount must be a positive safe integer in paise');
    if (fromId === toId) throw new BadRequestException('Source and destination accounts must differ');
    const key = this.requireKey(keyHeader), hash = this.hash({ type: 'TRANSFER', fromAccountId: fromId, toAccountId: toId, amount });
    try {
      return this.database.db.transaction(() => {
        const from = this.account(fromId); this.authorize(from, userId); this.account(toId);
        const existing = this.prior(key, hash); if (existing) return { ...existing, replayed: true };
        this.idempotency.assertIssuable(userId, key);
        const dup = this.recentDuplicate({
          type: 'TRANSFER', fromAccountId: fromId, toAccountId: toId, amount,
        });
        if (dup){
          this.idempotency.consume(userId, key, dup.id); 
          return { ...dup, replayed: true };
        }
        const debit = this.database.db.prepare('UPDATE user_accounts SET balance=balance-?,updated_at=datetime(\'now\') WHERE id=? AND balance>=?').run(amount, fromId, amount);
        if (debit.changes !== 1) throw new ConflictException('Insufficient balance');
        const credit = this.database.db.prepare('UPDATE user_accounts SET balance=balance+?,updated_at=datetime(\'now\') WHERE id=? AND balance<=?').run(amount, toId, Number.MAX_SAFE_INTEGER - amount);
        if (credit.changes !== 1) throw new ConflictException('Balance exceeds the supported safe integer range');
        const tx = this.database.db.prepare("INSERT INTO transactions(idempotency_key,request_hash,type,from_account_id,to_account_id,amount,status) VALUES(?,?,'TRANSFER',?,?,?,'SUCCESS')").run(key, hash, fromId, toId, amount);
        this.idempotency.consume(userId, key, tx.lastInsertRowid);
        return { ...(this.database.db.prepare('SELECT id,type,from_account_id AS fromAccountId,to_account_id AS toAccountId,amount,status,created_at AS createdAt FROM transactions WHERE id=?').get(tx.lastInsertRowid) as Omit<TransactionDto, 'replayed'>), replayed: false };
      }).immediate();
    } catch (error) { if ((error as Error).message.includes('UNIQUE')) { const existing = this.prior(key, hash); if (existing) return { ...existing, replayed: true }; } throw error; }
  }
  balance(userId: number, id: number) { const account = this.account(id); this.authorize(account, userId); return { accountId: account.id, balancePaise: account.balance, balanceRupees: `${Math.floor(account.balance / 100)}.${String(account.balance % 100).padStart(2, '0')}` }; }
  history(userId: number, id: number, limit: number, offset: number) {
    const account = this.account(id); this.authorize(account, userId);
    return this.database.db.prepare('SELECT id AS transactionId,type,amount AS amountPaise,from_account_id AS fromAccountId,to_account_id AS toAccountId,status,created_at AS createdAt FROM transactions WHERE from_account_id=? OR to_account_id=? ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?').all(id, id, limit, offset);
  }
  private recentDuplicate(intent: {
    type: 'DEPOSIT' | 'TRANSFER';
    fromAccountId?: number | null;
    toAccountId: number;
    amount: number;
  }): Omit<TransactionDto, 'replayed'> | undefined  {
    return this.database.db.prepare(
      `SELECT id,type,from_account_id AS fromAccountId,to_account_id AS toAccountId,amount,status,created_at AS createdAt
         FROM transactions
        WHERE type=?
          AND from_account_id IS ?
          AND to_account_id=?
          AND amount=?
          AND status='SUCCESS'
          AND created_at >= datetime('now', ?)
        ORDER BY created_at DESC
        LIMIT 1`
    ).get(
      intent.type,
      intent.fromAccountId ?? null,
      intent.toAccountId,
      intent.amount,
      `-${this.DUPLICATE_WINDOW_SECONDS} seconds`,
    ) as Omit<TransactionDto, 'replayed'> | undefined;
  }
}
