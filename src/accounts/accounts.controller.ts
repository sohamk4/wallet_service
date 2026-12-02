import { Body, Controller, Get, Headers, Param, ParseIntPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, JwtAuthGuard, AuthUser } from '../common/auth';
import { AmountDto, PaginationDto, TransferDto } from './dto';
import { WalletService } from './wallet.service';
@ApiTags('Wallet') @ApiBearerAuth() @UseGuards(JwtAuthGuard)
@Controller('api')
export class AccountsController {
  constructor(private readonly wallet: WalletService) {}
  @Post('accounts/:accountId/deposit') deposit(@CurrentUser() user: AuthUser,@Param('accountId', ParseIntPipe) id: number,@Body() body: AmountDto,@Headers('idempotency-key') key?: string,) { return this.wallet.deposit(user.id, id, body.amount, key); }
  @Post('transfers') transfer(@CurrentUser() user: AuthUser, @Body() body: TransferDto, @Headers('idempotency-key') key?: string) { return this.wallet.transfer(user.id, body.fromAccountId, body.toAccountId, body.amount, key); }
  @Get('accounts/:accountId/balance') balance(@CurrentUser() user: AuthUser, @Param('accountId', ParseIntPipe) id: number) { return this.wallet.balance(user.id, id); }
  @Get('accounts/:accountId/transactions') history(@CurrentUser() user: AuthUser, @Param('accountId', ParseIntPipe) id: number, @Query() page: PaginationDto) { return this.wallet.history(user.id, id, page.limit, page.offset); }
}
