import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { IdempotencyService } from './idempotency.service';
import { WalletService } from './wallet.service';

const WINDOW_SECONDS = 10;

const fakeConfig = {
  get: (key: string) => (key === 'IDEMPOTENCY_TTL_SECONDS' ? '86400' : undefined),
} as unknown as ConstructorParameters<typeof IdempotencyService>[1];

describe('WalletService (isolated SQLite)', () => {
  let directory: string;
  let database: DatabaseService;
  let idempotency: IdempotencyService;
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
    idempotency = new IdempotencyService(database, fakeConfig);
    wallet = new WalletService(database, idempotency);

    const insertUser = database.db.prepare(
      "INSERT INTO users(name,email,password_hash) VALUES('Test',?,'x')",
    );
    userA = Number(insertUser.run(`${Math.random()}@test.local`).lastInsertRowid);
    userB = Number(insertUser.run(`${Math.random()}@test.local`).lastInsertRowid);

    first  = Number(database.db.prepare('INSERT INTO user_accounts(user_id) VALUES(?)').run(userA).lastInsertRowid);
    second = Number(database.db.prepare('INSERT INTO user_accounts(user_id) VALUES(?)').run(userB).lastInsertRowid);
  });

  afterEach(() => {
    database.db.close();
    rmSync(directory, { recursive: true, force: true });
  });

  
  // Issue a key for the given user and return its string.
  // Every deposit/transfer call must use one of these — raw strings are rejected.
  const issue = (userId: number): string => idempotency.issue(userId).idempotencyKey;

  const deposit = (userId: number, accountId: number, amount: number, key: string) =>
    wallet.deposit(userId, accountId, amount, key);

  const transfer = (userId: number, from: number, to: number, amount: number, key: string) =>
    wallet.transfer(userId, from, to, amount, key);

  const ageTransactions = (seconds = WINDOW_SECONDS + 1) =>
    database.db.prepare(`UPDATE transactions SET created_at = datetime('now', ?)`).run(`-${seconds} seconds`);

  const ageIssuedKeys = (seconds = WINDOW_SECONDS + 1) =>
    database.db.prepare(`UPDATE issued_idempotency_keys SET expires_at = datetime('now', ?)`).run(`-${seconds} seconds`);

  const txCount = () =>
    (database.db.prepare('SELECT COUNT(*) AS count FROM transactions').get() as { count: number }).count;

  // ─────────────────────────────────────────────────────────────────────────────
  // Happy path
  // ─────────────────────────────────────────────────────────────────────────────

  it('transfers atomically and includes transfer for both accounts', () => {
    const d = deposit(userA, first, 10000, issue(userA));
    expect(d).toMatchObject({ type: 'DEPOSIT', toAccountId: first, amount: 10000 });

    const t = transfer(userA, first, second, 2500, issue(userA));
    expect(t).toMatchObject({ type: 'TRANSFER', fromAccountId: first, toAccountId: second, amount: 2500 });

    expect(wallet.balance(userA, first).balancePaise).toBe(7500);
    expect(wallet.balance(userB, second).balancePaise).toBe(2500);
    expect(wallet.history(userB, second, 10, 0)).toHaveLength(1);
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Insufficient funds
  // ─────────────────────────────────────────────────────────────────────────────

  it('does not debit on insufficient funds', () => {
    expect(() => transfer(userA, first, second, 100, issue(userA))).toThrow(ConflictException);
    expect(wallet.balance(userA, first).balancePaise).toBe(0);
    expect(wallet.balance(userB, second).balancePaise).toBe(0);
    expect(txCount()).toBe(0);
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Idempotency-key path
  //
  it('replays the same key with the same payload', () => {
    const key = issue(userA);
    const original = deposit(userA, first, 10, key);

    const replay = deposit(userA, first, 10, key);
    expect(replay.id).toBe(original.id);

    expect(wallet.balance(userA, first).balancePaise).toBe(10);
    expect(txCount()).toBe(1);
  });

  it('rejects reusing a consumed key for a different payload', () => {
    const key = issue(userA);
    deposit(userA, first, 10, key);

    expect(() => deposit(userA, first, 11, key)).toThrow(BadRequestException);

    expect(wallet.balance(userA, first).balancePaise).toBe(10);
    expect(txCount()).toBe(1);
  });

  it('returns the same response shape on replay as on first commit', () => {
    const key = issue(userA);
    const a = deposit(userA, first, 55, key);
    const b = deposit(userA, first, 55, key);

    expect(Object.keys(b).sort()).toEqual(Object.keys(a).sort());
    expect(b).toMatchObject({ id: a.id, type: a.type, amount: a.amount, status: a.status });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Double-click guard: two different keys, same intent
  //
  // The intent guard short-circuits *before* assertIssuable would consume the
  // second key — so the second key is consumed against the *first* transaction.
  // That's the behavior of the current implementation: `dup` is returned and
  // the key is marked used. Verify balance is only moved once.
  // ─────────────────────────────────────────────────────────────────────────────
  it('collapses a double-click transfer with two different keys into one transaction', () => {
    deposit(userA, first, 1000, issue(userA));
    ageTransactions();

    const key1 = issue(userA);
    const key2 = issue(userA);
    const a = transfer(userA, first, second, 500, key1);
    const b = transfer(userA, first, second, 500, key2);

    expect(b.id).toBe(a.id);
    expect(wallet.balance(userA, first).balancePaise).toBe(500);
    expect(wallet.balance(userB, second).balancePaise).toBe(500);
    expect(txCount()).toBe(2);   // seed deposit + one transfer
  });

  it('collapses a double-click deposit with two different keys into one transaction', () => {
    const a = deposit(userA, first, 300, issue(userA));
    const b = deposit(userA, first, 300, issue(userA));

    expect(b.id).toBe(a.id);
    expect(wallet.balance(userA, first).balancePaise).toBe(300);
    expect(txCount()).toBe(1);
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Legitimate repeats after the window
  // ─────────────────────────────────────────────────────────────────────────────

  it('allows a legitimate repeat with a new key after the window expires', () => {
    deposit(userA, first, 1000, issue(userA));
    ageTransactions();

    transfer(userA, first, second, 500, issue(userA));
    ageTransactions();

    transfer(userA, first, second, 500, issue(userA));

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

    deposit(userA, first, 1000, issue(userA));
    ageTransactions();

    const a = transfer(userA, first, second, 200, issue(userA));
    const b = transfer(userA, first, third,  200, issue(userA));

    expect(a.id).not.toBe(b.id);
    expect(wallet.balance(userA, first).balancePaise).toBe(600);
  });

  it('does not block a different amount inside the window', () => {
    deposit(userA, first, 1000, issue(userA));
    ageTransactions();

    const a = transfer(userA, first, second, 200, issue(userA));
    const b = transfer(userA, first, second, 300, issue(userA));

    expect(a.id).not.toBe(b.id);
    expect(wallet.balance(userA, first).balancePaise).toBe(500);
    expect(wallet.balance(userB, second).balancePaise).toBe(500);
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Missing / malformed / unknown key
  // ─────────────────────────────────────────────────────────────────────────────

  it('rejects a missing or malformed Idempotency-Key', () => {
    expect(() => deposit(userA, first, 100, undefined as unknown as string)).toThrow(BadRequestException);
    expect(() => deposit(userA, first, 100, '')).toThrow(BadRequestException);
    expect(() => deposit(userA, first, 100, 'short')).toThrow(BadRequestException);
    expect(() => deposit(userA, first, 100, 'has spaces in it')).toThrow(BadRequestException);
  });

  it('rejects a key that was never issued by the server', () => {
    expect(() => deposit(userA, first, 100, '550e8400-e29b-41d4-a716-446655440000'))
      .toThrow(BadRequestException);
  });

  it("rejects another user's issued key", () => {
    const keyForB = issue(userB);
    // userA tries to use a key issued to userB.
    expect(() => deposit(userA, first, 100, keyForB)).toThrow(BadRequestException);
  });

  it('rejects an expired issued key', () => {
    const key = issue(userA);
    ageIssuedKeys();   // pushes expires_at into the past
    expect(() => deposit(userA, first, 100, key)).toThrow(BadRequestException);
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Concurrency
  // ─────────────────────────────────────────────────────────────────────────────

  it('returns the same transaction for repeated same-key calls', () => {
    const key = issue(userA);
    const results = Array.from({ length: 8 }, () => deposit(userA, first, 123, key));

    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect(wallet.balance(userA, first).balancePaise).toBe(123);
    expect(txCount()).toBe(1);
  });

  it('recovers from a UNIQUE violation by returning the existing row', () => {

    const key = issue(userA);
    const original = deposit(userA, first, 123, key);
    ageTransactions();

    const walletInternals = wallet as unknown as {
      prior: (...args: unknown[]) => unknown;
    };
    const priorSpy = jest.spyOn(walletInternals, 'prior').mockReturnValueOnce(undefined);

    const idemInternals = idempotency as unknown as {
      assertIssuable: (...args: unknown[]) => void;
    };
    const assertSpy = jest.spyOn(idemInternals, 'assertIssuable').mockImplementationOnce(() => undefined);

    const replayed = deposit(userA, first, 123, key);

    expect(replayed.id).toBe(original.id);
    expect(txCount()).toBe(1);

    priorSpy.mockRestore();
    assertSpy.mockRestore();
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Authorization
  // ─────────────────────────────────────────────────────────────────────────────

  it('rejects access to another user account', () => {
    expect(() => wallet.balance(userA, second)).toThrow();
    expect(() => deposit(userA, second, 1, issue(userA))).toThrow();
    expect(() => transfer(userA, second, first, 1, issue(userA))).toThrow();
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Persistence
  // ─────────────────────────────────────────────────────────────────────────────

  it('rejects a negative balance at the database layer and persists across reopen', () => {
    expect(() =>
      database.db.prepare('UPDATE user_accounts SET balance=-1 WHERE id=?').run(first),
    ).toThrow();

    deposit(userA, first, 789, issue(userA));

    database.db.close();
    database = new DatabaseService();
    idempotency = new IdempotencyService(database, fakeConfig);
    wallet = new WalletService(database, idempotency);

    expect(wallet.balance(userA, first).balancePaise).toBe(789);
    expect(wallet.history(userA, first, 10, 0)).toHaveLength(1);
  });
});
