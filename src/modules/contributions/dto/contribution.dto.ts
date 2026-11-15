import {
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

const MONEY_RE = /^\d+(\.\d{1,2})?$/;

export class ReportContributionDto {
  @IsString()
  @Matches(MONEY_RE, { message: 'amount must be a valid money string' })
  amount: string;

  @IsDateString()
  paymentDate: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  paymentReference?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  paymentChannel?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  paymentMethod?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class DecideContributionDto {
  @IsIn(['VERIFY', 'REJECT'])
  decision: 'VERIFY' | 'REJECT';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class ReverseContributionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;
}
