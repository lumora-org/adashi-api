import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

const MONEY_RE = /^\d+(\.\d{1,2})?$/;

export class CreatePurchaseDto {
  @IsString()
  @IsNotEmpty()
  groupId: string;

  @IsString()
  @IsNotEmpty()
  planCode: string;

  @IsOptional()
  @IsString()
  roundId?: string;
}

export class ReportPaymentDto {
  @IsString()
  @Matches(MONEY_RE, { message: 'amount must be a valid money string' })
  amount: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  paymentMethod: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  paymentReference?: string;
}

export class UpgradePurchaseDto {
  @IsString()
  @IsIn(['STANDARD', 'PREMIUM', 'ENTERPRISE'])
  targetPlanCode: string;
}

export class VerifyPurchaseDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class RejectPurchaseDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;
}
