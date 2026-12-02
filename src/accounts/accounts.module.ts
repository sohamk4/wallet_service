import { Module } from '@nestjs/common';
import { AccountsController } from './accounts.controller';
import { WalletService } from './wallet.service';
@Module({ controllers: [AccountsController], providers: [WalletService] })
export class AccountsModule {}
