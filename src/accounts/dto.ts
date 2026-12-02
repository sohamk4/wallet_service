import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsPositive, Max, Min } from 'class-validator';
export class AmountDto { @ApiProperty({ example: 10000, description: 'Positive integer amount in paise' }) @Type(() => Number) @IsInt() @IsPositive() @Max(Number.MAX_SAFE_INTEGER) amount!: number; }
export class TransferDto extends AmountDto {
  @ApiProperty() @Type(() => Number) @IsInt() @IsPositive() fromAccountId!: number;
  @ApiProperty() @Type(() => Number) @IsInt() @IsPositive() toAccountId!: number;
}
export class PaginationDto {
  @ApiProperty({ required: false, default: 50 }) @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 50;
  @ApiProperty({ required: false, default: 0 }) @Type(() => Number) @IsInt() @Min(0) offset = 0;
}

export interface TransactionRow {
  id: number;
  type: 'DEPOSIT' | 'TRANSFER';
  from_account_id: number | null;
  to_account_id: number | null;
  amount: number;
  status: 'SUCCESS' | 'FAILED' | 'PENDING';
  created_at: string;
}

export interface TransactionDto {
  id: number;
  type: 'DEPOSIT' | 'TRANSFER';
  fromAccountId: number | null;
  toAccountId: number | null;
  amount: number;
  status: 'SUCCESS' | 'FAILED' | 'PENDING';
  createdAt: string;
  replayed: boolean;
}

export class IdempotencyKeyDto {
  @ApiProperty({
    example: '550e8400-e29b-41d4-a716-446655440000',
    description: 'Send this value as the Idempotency-Key header on the mutating request.',
  })
  idempotencyKey!: string;

  @ApiProperty({
    example: '2026-12-02T11:30:00.000Z',
    description: 'Server-side issue time. The key is valid for the TTL documented in the API.',
  })
  issuedAt!: string;

  @ApiProperty({
    example: 86400,
    description: 'Seconds until the key expires and is purged from the store.',
  })
  expiresInSeconds!: number;
}