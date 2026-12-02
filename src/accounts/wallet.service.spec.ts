import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { TransactionDto } from './dto';
import { WalletService } from './wallet.service';

const WINDOW_SECONDS = 10;

const k = (s: string) => s.padEnd(16, 'x').slice(0, 128);

describe('WalletService (isolated SQLite)', () => {
  let directory: string;
  let database: DatabaseService;
  let wallet: WalletService;
  let userA: number;
  let userB: number;
  let first: number;  
  let second: number; 

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'wallet-test-'));
    process.env.DATA_DIR = directory;
    process.env.DATABASE_NAME = 'test.sqlite';
    database = new DatabaseService();
    wallet = new WalletService(database);

    const insertUser = database.db.prepare(
      "INSERT INTO users(name,email,password_hash) VALUES('Test',?,'x')",
    );
    userA = Number(insertUser.run(`${Math.random()}@test.local`).lastInsertRowid);
    userB = Number(insertUser.run(`${Math.random()}@test.local`).lastInsertRowid);

    first  = Number(database.db.prepare('INSERT INTO user_accounts(user_id) VALUES(?)').run(userA).lastInsertRowid);
    second = Number(database.db.prepare('INSERT INTO user_accounts(user_id) VALUES(?)').run(userB).lastInsertRowid);
  });

  const deposit = (...args: Parameters<WalletService['deposit']>): TransactionDto =>
    wallet.deposit(...args) as TransactionDto;
  const transfer = (...args: Parameters<WalletService['transfer']>): TransactionDto =>
    wallet.transfer(...args) as TransactionDto;

  afterEach(() => {
    database.db.close();
    rmSync(directory, { recursive: true, force: true });
  });

  const ageTransactions = (seconds = WINDOW_SECONDS + 1) =>
    database.db.prepare(`UPDATE transactions SET created_at = datetime('now', ?)`).run(`-${seconds} seconds`);

  const txCount = () =>
    (database.db.prepare('SELECT COUNT(*) AS count FROM transactions').get() as { count: number }).count;

  // ─────────────────────────────────────────────────────────────────────────────
  // Happy path
  // ─────────────────────────────────────────────────────────────────────────────

  it('transfers atomically and includes transfer for both accounts', () => {
    const d = deposit(userA, first, 10000, k('deposit-1'));
    expect(d).toMatchObject({ type: 'DEPOSIT', to_account_id: first, amount: 10000 });

    const t = transfer(userA, first, second, 2500, k('transfer-1'));
    expect(t).toMatchObject({ type: 'TRANSFER', from_account_id: first, to_account_id: second, amount: 2500 });

    expect(wallet.balance(userA, first).balancePaise).toBe(7500);
    expect(wallet.balance(userB, second).balancePaise).toBe(2500);
    expect(wallet.history(userB, second, 10, 0)).toHaveLength(1);
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Insufficient funds
  // ─────────────────────────────────────────────────────────────────────────────

  it('does not debit on insufficient funds', () => {
    expect(() => transfer(userA, first, second, 100, k('empty'))).toThrow(ConflictException);
    expect(wallet.balance(userA, first).balancePaise).toBe(0);
    expect(wallet.balance(userB, second).balancePaise).toBe(0);
    expect(txCount()).toBe(0);
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Idempotency-key path (separate from the intent guard)
  // ─────────────────────────────────────────────────────────────────────────────

  it('replays the same key with the same payload and rejects the same key with a different payload', () => {
    const original = deposit(userA, first, 10, k('retry'));

    const replay = deposit(userA, first, 10, k('retry'));
    expect(replay.id).toBe(original.id);
    expect(replay.id).toBe(original.id);

    // Same key, different amount => 409 from the key layer, before the intent guard.
    expect(() => deposit(userA, first, 11, k('retry'))).toThrow(ConflictException);

    expect(wallet.balance(userA, first).balancePaise).toBe(10);
    expect(txCount()).toBe(1);
  });

  it('returns the same response shape on replay as on first commit', () => {
    const a = deposit(userA, first, 55, k('shape'));
    const b = deposit(userA, first, 55, k('shape'));

    expect(b).toMatchObject({ id: a.id, type: a.type, amount: a.amount, status: a.status });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Double-click guard (Fix 2): two different keys, same intent
  // ─────────────────────────────────────────────────────────────────────────────

  it('collapses a double-click transfer with two different keys into one transaction', () => {
    deposit(userA, first, 1000, k('seed'));
    ageTransactions();

    const a = transfer(userA, first, second, 500, k('click-1'));
    const b = transfer(userA, first, second, 500, k('click-2'));

    expect(b.id).toBe(a.id);

    expect(wallet.balance(userA, first).balancePaise).toBe(500);
    expect(wallet.balance(userB, second).balancePaise).toBe(500);
    expect(txCount()).toBe(2);
  });

  it('collapses a double-click deposit with two different keys into one transaction', () => {
    const a = deposit(userA, first, 300, k('dep-1'));
    const b = deposit(userA, first, 300, k('dep-2'));

    expect(b.id).toBe(a.id);
    expect(wallet.balance(userA, first).balancePaise).toBe(300);
    expect(txCount()).toBe(1);
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Legitimate repeats after the window
  // ─────────────────────────────────────────────────────────────────────────────

  it('allows a legitimate repeat with a new key after the window expires', () => {
    deposit(userA, first, 1000, k('seed'));
    ageTransactions();

    transfer(userA, first, second, 500, k('first'));
    ageTransactions();

    const secondTransfer = transfer(userA, first, second, 500, k('second'));
    expect(wallet.balance(userA, first).balancePaise).toBe(0);
    expect(wallet.balance(userB, second).balancePaise).toBe(1000);
    expect(txCount()).toBe(3);   // seed + two transfers
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Different intent inside the window is NOT blocked
  // ─────────────────────────────────────────────────────────────────────────────

  it('does not block a different recipient inside the window', () => {
    const thirdUser = Number(
      database.db.prepare("INSERT INTO users(name,email,password_hash) VALUES('Third','third@test.local','x')").run().lastInsertRowid,
    );
    const third = Number(
      database.db.prepare('INSERT INTO user_accounts(user_id) VALUES(?)').run(thirdUser).lastInsertRowid,
    );
    deposit(userA, first, 1000, k('seed'));
    ageTransactions();

    const a = transfer(userA, first, second, 200, k('r1'));
    const b = transfer(userA, first, third,  200, k('r2'));

    expect(a.id).not.toBe(b.id);
    expect(wallet.balance(userA, first).balancePaise).toBe(600);
  });

  it('does not block a different amount inside the window', () => {
    deposit(userA, first, 1000, k('seed'));
    ageTransactions();

    const a = transfer(userA, first, second, 200, k('a1'));
    const b = transfer(userA, first, second, 300, k('a2'));

    expect(a.id).not.toBe(b.id);
    expect(wallet.balance(userA, first).balancePaise).toBe(500);
    expect(wallet.balance(userB, second).balancePaise).toBe(500);
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Missing / malformed key
  // ─────────────────────────────────────────────────────────────────────────────

  it('rejects a missing or malformed Idempotency-Key', () => {
    expect(() => deposit(userA, first, 100, undefined)).toThrow(BadRequestException);
    expect(() => deposit(userA, first, 100, '')).toThrow(BadRequestException);
    expect(() => deposit(userA, first, 100, 'short')).toThrow(BadRequestException);
    expect(() => deposit(userA, first, 100, 'has spaces in it')).toThrow(BadRequestException);
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Concurrency
  // ─────────────────────────────────────────────────────────────────────────────

  it('returns the same transaction for repeated same-key calls', () => {
    const results = Array.from({ length: 8 }, () => deposit(userA, first, 123, k('concurrent')));

    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect(wallet.balance(userA, first).balancePaise).toBe(123);
    expect(txCount()).toBe(1);
  });

  it('recovers from a UNIQUE violation by returning the existing row', () => {
    const original = deposit(userA, first, 123, k('race'));

    // Simulate the race: prior() misses (as if the competing transaction hadn't
    // committed yet), then INSERT hits UNIQUE, and the catch re-reads prior().
    const priorSpy = jest.spyOn(wallet as unknown as { prior: (...args: unknown[]) => unknown }, 'prior');
    priorSpy.mockReturnValueOnce(undefined);

    const replayed = deposit(userA, first, 123, k('race'));

    expect(replayed.id).toBe(original.id);
    expect(txCount()).toBe(1);

    priorSpy.mockRestore();
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Authorization
  // ─────────────────────────────────────────────────────────────────────────────

  it('rejects access to another user account', () => {
    expect(() => wallet.balance(userA, second)).toThrow();
    expect(() => deposit(userA, second, 1, k('wrong-owner'))).toThrow();
    expect(() => transfer(userA, second, first, 1, k('wrong-source'))).toThrow();
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Persistence
  // ─────────────────────────────────────────────────────────────────────────────

  it('rejects a negative balance at the database layer and persists across reopen', () => {
    expect(() =>
      database.db.prepare('UPDATE user_accounts SET balance=-1 WHERE id=?').run(first),
    ).toThrow();

    deposit(userA, first, 789, k('persist'));

    database.db.close();
    database = new DatabaseService();
    wallet = new WalletService(database);

    expect(wallet.balance(userA, first).balancePaise).toBe(789);
    expect(wallet.history(userA, first, 10, 0)).toHaveLength(1);
  });
});
