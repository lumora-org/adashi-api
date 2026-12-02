import {
  IsIn,
  IsDateString,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

const MONEY_RE = /^\d+(\.\d{1,2})?$/;

export class MarkPayoutSentDto {
  @IsString()
  @Matches(MONEY_RE, { message: 'amountSent must be a valid money string' })
  amountSent: string;

  @IsDateString()
  paymentDate: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  paymentReference?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  paymentMethod?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class ConfirmPayoutDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class ConfirmPayoutOnBehalfDto {
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  paymentReference?: string;
}

export class DisputePayoutDto {
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason: string;
}

export class ResolveDisputeDto {
  @IsIn(['RESOLVED', 'REJECTED'])
  decision: 'RESOLVED' | 'REJECTED';

  @IsString()
  @MinLength(5)
  @MaxLength(500)
  resolution: string;
}
