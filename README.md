# Wallet Service

A small NestJS wallet API. Amounts are integer paise throughout the API and database; rupees are only formatted for balance display.

## Stack and layout

Node.js(node v24.18.0), TypeScript strict mode, NestJS, SQLite (`better-sqlite3`), Passport JWT, bcrypt, class-validator, Jest, and Swagger. `src/auth` handles registration/login and JWT validation; `src/accounts` owns wallet endpoints and financial logic; `src/database` owns persistent storage and schema migrations. Controllers only map HTTP inputs to services.

## Setup

1. Install Node.js v24 or newer.
2. Run `npm install`.
3. Copy `.env.example` to `.env` and set a long random `JWT_SECRET` example `5iE662dBz1nn47ZA6c2xXFFgR32NqGYFJO5mPMKAadRTMjkmJR960JU21KBO1drr`.
4. Run `npm run db:init` to create the configured data directory/database. The app also initializes it on startup.
5. Run `npm run start:dev`; production uses `npm run build` followed by `npm run start:prod`.


`DATA_DIR` is resolved relative to the project root unless absolute. `DATABASE_NAME` selects the SQLite file. SQLite foreign keys, WAL mode, and the configurable `SQLITE_BUSY_TIMEOUT` are enabled. Version 1 is recorded in `schema_migrations`. Startup never removes/recreates a database; schema changes belong in forward migrations. The SQLite file and `.env` are ignored by git.

## Test

To run Tests as requried for submission run `npm test`, runs Jest against isolated temporary SQLite databases (never the development DB). Tests cover transfer accounting, insufficient funds, duplicate/conflicting idempotency, database balance constraints, and persistence. 

## Authentication

Register using `POST /api/auth/register`:

```json
{"name":"Soham","email":"soham@example.com","password":"SecurePassword123"}
```

The response contains a public user object and zero-balance account. Login with `POST /api/auth/login` and the same email/password. Send the returned `accessToken` on protected routes as `Authorization: Bearer <token>`. Passwords are bcrypt-hashed; hashes and JWT secrets are never returned. Tokens identify users using their `sub` claim. Account ownership is checked server-side for reads and writes; clients cannot choose their authenticated user ID.

## API And Test Using Swagger Docs

Swagger UI: `http://localhost:3000/api-docs`. Health: `GET /health`.

All routes below except health, register, and login require a Bearer JWT.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/auth/register` | Create user and wallet |
| POST | `/api/auth/login` | Issue JWT |
| POST | `/api/auth/users` | List All User |
| POST | `/api/idempotency-keys` | Generate Idempotency Key |
| POST | `/api/accounts/:accountId/deposit` | Deposit `{ "amount": 10000 }` paise |
| POST | `/api/transfers` | Transfer `{ "fromAccountId": 1, "toAccountId": 2, "amount": 5000 }` |
| GET | `/api/accounts/:accountId/balance` | Read paise and formatted rupees |
| GET | `/api/accounts/:accountId/transactions?limit=50&offset=0` | Read history, newest first |

⚠️ Important: After Login store the Access token in Authorize in Swagger docs, to test routes using Swagger Docs.

⚠️ Important: The request includes an ID on purpose, to demonstrate that authentication is working.

Deposit and transfer require a unique `Idempotency-Key` header generate it using `api/idempotency-keys` for each transaction. A same-key/same-payload retry returns the original transaction without moving money again. Reusing the key for a different operation returns HTTP 409. Keys are global across accounts. Transfers appear in the histories of both source and destination accounts. Other common statuses: 400 invalid input, 401 invalid/missing JWT, 403 account ownership violation, 404 missing account, 409 insufficient funds or idempotency conflict. Error responses use Nest's consistent `{statusCode,message,error}` format and do not reveal database internals.


## Integrity and concurrency

Registration uses one immediate SQLite transaction to create the user and account. Deposits and transfers run idempotency lookup, ownership checks, conditional debit/credit, and transaction insertion under `BEGIN IMMEDIATE` (provided by better-sqlite3's immediate transaction wrapper). SQLite serializes writers; a busy timeout allows short lock contention to resolve. Conditional debit and the database `CHECK(balance >= 0)` prevent overdrafts. Database constraints enforce unique email/account owner/idempotency key and valid foreign keys. Transfers are recorded as one immutable successful transaction containing both account IDs.
