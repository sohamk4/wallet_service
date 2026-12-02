# Task: Build a Wallet Service

Build a small, reliable wallet service using **Node.js, TypeScript, NestJS, SQLite, and JWT authentication**.

The service manages user accounts with balances stored in **paise (integer values)**. Users should be able to create accounts, deposit money, transfer money between accounts, and check balances.

Prioritize correctness, data integrity, concurrency safety, security, and clean architecture. Avoid unnecessary enterprise-level complexity.

## 1. Technology Stack

- Node.js
- TypeScript (strict mode)
- NestJS
- SQLite for persistent storage
- TypeORM or a suitable SQLite-compatible ORM/query layer
- dotenv / NestJS ConfigModule for environment configuration
- JWT authentication using Passport and @nestjs/jwt
- bcrypt for password hashing
- Jest for automated testing
- Supertest for HTTP endpoint testing
- Swagger/OpenAPI for API documentation

Use a database library that supports explicit transactions and concurrency control.

## 2. Project Architecture

Follow NestJS modular architecture with clear separation of responsibilities.

Suggested modules:

- **AuthModule:** Registration, login, JWT generation, and authentication.
- **UsersModule:** User creation and user-related operations.
- **AccountsModule:** Wallet account management and balance retrieval.
- **TransactionsModule:** Deposits, transfers, and transaction history.
- **DatabaseModule:** SQLite connection, initialization, and migrations.

Use NestJS components appropriately:

- **Controllers:** Handle HTTP requests and responses.
- **Services:** Implement business logic.
- **Repositories:** Handle database operations.
- **Guards:** Protect authenticated endpoints using JWT.
- **DTOs:** Validate and define incoming request structures.
- **Entities:** Define database tables and relationships.
- **Filters:** Handle exceptions and return consistent error responses.

Keep financial business logic inside services, not controllers.

Suggested folder structure:

```text
wallet-service/
├── src/
│   ├── auth/
│   │   ├── auth.module.ts
│   │   ├── auth.controller.ts
│   │   ├── auth.service.ts
│   │   ├── strategies/
│   │   ├── guards/
│   │   └── dto/
│   ├── users/
│   │   ├── users.module.ts
│   │   ├── users.controller.ts
│   │   ├── users.service.ts
│   │   ├── users.repository.ts
│   │   └── entities/
│   ├── accounts/
│   │   ├── accounts.module.ts
│   │   ├── accounts.controller.ts
│   │   ├── accounts.service.ts
│   │   ├── accounts.repository.ts
│   │   └── dto/
│   ├── transactions/
│   │   ├── transactions.module.ts
│   │   ├── transactions.controller.ts
│   │   ├── transactions.service.ts
│   │   ├── transactions.repository.ts
│   │   └── dto/
│   ├── database/
│   │   ├── database.module.ts
│   │   ├── migrations/
│   │   └── entities/
│   ├── common/
│   │   ├── filters/
│   │   ├── decorators/
│   │   └── guards/
│   ├── app.module.ts
│   └── main.ts
├── data/
├── tests/
├── .env
├── .env.example
├── .gitignore
├── package.json
├── tsconfig.json
└── README.md
```

Adjust the structure if necessary while maintaining modularity and separation of concerns.

## 3. Database Setup and Persistence

Create a `data` folder at the project root to store the SQLite database.

Use `.env` to configure the database directory globally.

Example:

```env
PORT=3000
NODE_ENV=development
DATA_DIR=./data
DATABASE_NAME=wallet.sqlite

JWT_SECRET=your_secret_key
JWT_EXPIRES_IN=1h
```

Requirements:

- Resolve paths using Node.js path utilities.
- Create the data directory automatically if it does not exist.
- Create the SQLite database automatically.
- Keep database initialization separate from application startup.
- Enable SQLite foreign key constraints.
- Configure a reasonable SQLite busy timeout.
- Use appropriate database constraints and indexes.
- Ensure data survives application restarts.
- Implement a simple migration mechanism using schema versions.
- Never delete or recreate an existing database during normal startup.
- Do not use automatic schema synchronization in production.

### Database Tables

**users**

- id (primary key)
- name
- email (unique)
- password_hash
- created_at

**user_accounts**

- id (primary key)
- user_id (foreign key referencing users)
- balance (INTEGER, stored in paise, default 0)
- created_at
- updated_at

Each user should have one wallet account. Enforce this using a UNIQUE constraint on user_id.

Add a database-level CHECK constraint to prevent negative balances.

**transactions**

- id (primary key)
- idempotency_key (NOT NULL, UNIQUE)
- request_hash
- type (DEPOSIT or TRANSFER)
- from_account_id (nullable for deposits)
- to_account_id
- amount (INTEGER, stored in paise)
- status
- created_at

Requirements:

- Every financial operation must have its own unique idempotency key.
- Enforce uniqueness using a database-level UNIQUE constraint.
- Do not allow multiple transactions to share the same idempotency key.
- Store a hash of the normalized request payload to detect key reuse with different data.
- A transfer must be represented by one transaction record containing both source and destination account IDs.
- Keep successful transaction records immutable.

## 4. Authentication and Authorization

Implement JWT-based authentication using NestJS Passport and JWT strategy.

### A. Registration

`POST /api/auth/register`

Request:

```json
{
  "name": "Soham",
  "email": "soham@example.com",
  "password": "SecurePassword123"
}
```

Requirements:

- Create a user.
- Hash the password using bcrypt.
- Create the user's wallet account with zero balance.
- Create the user and wallet atomically.
- Return user and account details.
- Never return the password hash.

### B. Login

`POST /api/auth/login`

Request:

```json
{
  "email": "soham@example.com",
  "password": "SecurePassword123"
}
```

Requirements:

- Verify email and password.
- Compare the password using bcrypt.
- Generate a signed JWT.
- Include the authenticated user's ID in the JWT payload.
- Return the access token and expiration information.
- Never expose password hashes or JWT secrets.

### C. JWT Protection

Implement a JWT authentication Guard.

Protect the following endpoints:

- Deposit money.
- Transfer money.
- Read wallet balance.
- Read transaction history.

Requirements:

- Expect JWT in the Authorization header:

```text
Authorization: Bearer <JWT_TOKEN>
```

- Verify the token signature and expiration.
- Extract the authenticated user ID from the token.
- Reject missing, invalid, or expired tokens with HTTP 401.
- Use NestJS Guards rather than manually validating tokens inside controllers.
- Use a custom decorator if useful to access the authenticated user.

### D. Authorization

Authentication alone is not sufficient.

- A user must only access their own wallet account.
- A user must not deposit into another user's wallet.
- A user must not transfer money from another user's wallet.
- A user must not read another user's balance or transaction history.
- For transfers, verify ownership of the source account.
- The recipient account must exist, but does not need to belong to the sender.

Return HTTP 403 when an authenticated user attempts an unauthorized operation.

Do not trust user IDs supplied by the client when identifying the authenticated user.

## 5. Core Wallet Features and API Endpoints

### A. Create Account

Account creation is handled through registration.

`POST /api/auth/register`

Each registered user automatically receives one wallet account initialized with zero balance.

### B. Deposit Money

`POST /api/accounts/:accountId/deposit`

Protected by JWT authentication.

Request:

```json
{
  "amount": 10000
}
```

Requirements:

- Amount is in paise.
- Only positive integer amounts are accepted.
- Verify that the authenticated user owns the account.
- Increase the account balance.
- Record the deposit in the transactions table.
- Require an Idempotency-Key header.
- Update the balance and create the transaction record atomically.

### C. Transfer Money

`POST /api/transfers`

Protected by JWT authentication.

Request:

```json
{
  "fromAccountId": 1,
  "toAccountId": 2,
  "amount": 5000
}
```

Requirements:

- Only positive integer amounts are accepted.
- Both accounts must exist.
- Source and destination must be different.
- Verify that the authenticated user owns the source account.
- The sender must have sufficient balance.
- Deduct the amount from the sender and credit the recipient.
- Record the transfer in the transactions table.
- Require an Idempotency-Key header.
- Both balance updates and transaction insertion must happen atomically.
- If any operation fails, roll back the entire transfer.
- Never allow negative balances.

### D. Read Balance

`GET /api/accounts/:accountId/balance`

Protected by JWT authentication.

Requirements:

- Verify that the authenticated user owns the account.
- Return the current balance in paise.
- Also return the balance in rupees for readability.
- Return an appropriate error if the account does not exist.

Example:

```json
{
  "accountId": 1,
  "balancePaise": 10000,
  "balanceRupees": "100.00"
}
```

### E. Transaction History

`GET /api/accounts/:accountId/transactions`

Protected by JWT authentication.

Requirements:

- Verify account ownership.
- Return deposits received and transfers sent or received.
- Include transaction ID, type, amount, source account, destination account, status, and timestamp.
- Support pagination using limit and offset.
- Return transactions in descending chronological order.
- Ensure a transfer appears in the history of both participating accounts.

### F. Health Check

`GET /health`

Return application status and database connectivity status.

This endpoint can remain publicly accessible.

Do not expose sensitive configuration or internal error details.

## 6. Idempotency

Implement idempotency for deposit and transfer requests.

Use the `Idempotency-Key` HTTP header.

Requirements:

- Require a unique idempotency key for every deposit and transfer request.
- Store the key in the transactions table.
- Enforce a UNIQUE database constraint on idempotency_key.
- Generate a request hash from the normalized operation details.
- A repeated request with the same key and same payload must not execute the financial operation again.
- Return the original transaction result for duplicate requests.
- Reusing the same key with a different payload must return HTTP 409 Conflict.
- Handle simultaneous requests with the same key safely.
- Perform idempotency checks and financial operations within database transactions.
- Do not rely only on application-level checks.

The idempotency key must be unique across the entire transactions table, not merely within an account.

## 7. Concurrency and Data Integrity

Multiple deposits and transfers may execute simultaneously.

Implement proper SQLite transaction handling to ensure:

- No lost balance updates.
- No double spending.
- No negative balances.
- No money is created or lost during transfers.
- Debit, credit, and transaction recording are atomic.
- Concurrent requests are handled safely.

Use appropriate SQLite locking, such as `BEGIN IMMEDIATE`, where necessary.

Example conditional debit:

```sql
UPDATE user_accounts
SET balance = balance - ?
WHERE id = ?
AND balance >= ?;
```

Requirements:

- Check affected rows before proceeding.
- Use proper transaction isolation and locking.
- Configure a busy timeout.
- Avoid holding database write locks longer than necessary.
- Roll back on any failure.
- Do not rely only on checking balances in application memory.

## 8. Automated Tests

Use Jest and Supertest.

Write automated tests covering:

**Test 1: Successful transfer**

- Register two users.
- Authenticate the sender.
- Deposit money.
- Transfer money successfully.
- Verify both balances.
- Verify the transaction record.

**Test 2: Insufficient balance**

- Attempt a transfer with insufficient funds.
- Verify it is rejected.
- Verify neither account balance changes.
- Verify no successful transaction is recorded.

**Test 3: Idempotency**

- Send the same deposit or transfer request twice using the same key.
- Verify money moves only once.
- Verify the original transaction result is returned.
- Verify reusing the key with a different payload returns HTTP 409.

**Test 4: Concurrent transfers**

- Create accounts with known initial balances.
- Execute multiple transfers concurrently using Promise.all.
- Verify accepted and rejected transfers behave correctly.
- Verify no account has a negative balance.
- Verify total money across all accounts remains unchanged by transfers.
- Ensure requests genuinely execute concurrently.

**Test 5: Persistence**

- Create accounts and deposit money.
- Close the database connection.
- Reinitialize the database connection.
- Verify balances and transaction history remain intact.

**Test 6: Concurrent idempotency**

- Send multiple simultaneous requests with the same idempotency key and payload.
- Verify the financial operation executes exactly once.
- Verify duplicate responses refer to the same transaction.

**Test 7: Database constraints**

- Attempt to insert a negative balance directly.
- Verify the database rejects it.
- Verify foreign key constraints work.
- Verify duplicate idempotency keys are rejected.

**Test 8: Authentication**

- Verify protected endpoints reject requests without a JWT.
- Verify invalid and expired tokens are rejected.
- Verify valid tokens allow access.

**Test 9: Authorization**

- Verify a user cannot access another user's balance.
- Verify a user cannot deposit into another user's account.
- Verify a user cannot transfer from another user's account.
- Verify a user cannot access another user's transaction history.

Use an isolated temporary SQLite database for tests. Never use the actual development database.

## 9. Error Handling and Validation

Implement centralized exception handling and consistent API responses.

Handle:

- Invalid request bodies.
- Missing or invalid account IDs.
- Invalid amounts (zero, negative, decimal, non-numeric).
- Insufficient balance.
- Missing accounts.
- Invalid or missing JWT.
- Expired JWT.
- Unauthorized account access.
- Duplicate idempotency keys with different payloads.
- Database errors.
- Invalid pagination parameters.
- Duplicate email registration.

Use appropriate HTTP status codes:

- 200: Successful operation.
- 201: Account created.
- 400: Invalid request.
- 401: Unauthorized or invalid authentication.
- 403: Authenticated user lacks permission.
- 404: Account not found.
- 409: Insufficient balance or idempotency conflict.
- 500: Internal server error.

Never expose internal database errors, stack traces, password hashes, or JWT secrets.

Validate monetary amounts as positive safe integers.

Use integer arithmetic exclusively for monetary calculations.

## 10. Code Quality and Security

- Use TypeScript strict mode.
- Use NestJS dependency injection and modules properly.
- Define DTOs with class-validator and class-transformer.
- Use a global validation pipe.
- Keep services, controllers, and repositories independent.
- Use parameterized database queries.
- Never store plain-text passwords.
- Never expose password hashes.
- Never allow users to directly modify wallet balances through an API.
- Avoid unnecessary abstractions and dependencies.
- Add meaningful comments explaining transaction and concurrency handling.
- Include `.env.example`.
- Include `.gitignore` excluding `.env`, SQLite database files, and build output.
- Do not expose database files or secrets.

Implement graceful shutdown:

- Handle SIGINT and SIGTERM.
- Stop accepting new requests.
- Close the HTTP server.
- Close the SQLite connection cleanly.

## 11. API Documentation

Create a Swagger/OpenAPI specification.

Expose Swagger UI at:

`/api-docs`

Document:

- Registration and login.
- JWT authentication requirements.
- All protected endpoints.
- Request parameters and headers.
- Request and response bodies.
- Expected HTTP status codes.
- Idempotency behavior.
- Authorization rules.
- Error response formats.

Configure the Swagger UI to support Bearer JWT authentication.

## 12. Documentation

Create a README.md containing:

- Project overview.
- Technology stack.
- Architecture and folder structure.
- Setup and installation instructions.
- Environment configuration.
- Database initialization and migration explanation.
- Registration and login instructions.
- How to obtain and use JWT tokens.
- API endpoints with example requests and responses.
- How idempotency works.
- How concurrent transfers are handled.
- How SQLite transactions protect financial operations.
- How to run automated tests.
- How to start the development and production server.

## 13. Execution Instructions

Before implementation:

1. Inspect the existing project directory.
2. Understand existing configuration and code.
3. Propose the folder structure and implementation approach.
4. Explain how JWT authentication and account authorization will work.
5. Explain how SQLite transactions, idempotency, and concurrent writes will be handled.

Then implement the complete service.

After implementation:

1. Install dependencies.
2. Initialize the SQLite database.
3. Run all automated tests.
4. Fix failing tests.
5. Verify that the application starts successfully.
6. Verify that the database survives a server restart.
7. Verify JWT-protected endpoints.
8. Verify that no existing data is accidentally overwritten.

Do not leave TODOs, placeholder implementations, or unimplemented tests.

Prioritize correctness, atomicity, data integrity, concurrency safety, authentication, and maintainable code over unnecessary complexity.