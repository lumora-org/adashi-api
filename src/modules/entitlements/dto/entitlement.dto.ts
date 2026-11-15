import { IsNotEmpty, IsString } from 'class-validator';

export class ReserveEntitlementDto {
  @IsString()
  @IsNotEmpty()
  groupId: string;

  @IsString()
  @IsNotEmpty()
  planCode: string;
}

export class EntitlementReservationRefDto {
  @IsString()
  @IsNotEmpty()
  reservationId: string;
}
