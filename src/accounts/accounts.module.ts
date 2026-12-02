import { Module } from '@nestjs/common';
import { AccountsController } from './accounts.controller';
import { WalletService } from './wallet.service';
import { IdempotencyService } from './idempotency.service';
@Module({ controllers: [AccountsController], providers: [WalletService,IdempotencyService] })
export class AccountsModule {}
