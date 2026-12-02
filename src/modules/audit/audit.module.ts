import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditService } from './audit.service';
import { AuditLog } from './entities/audit-log.entity';
import { FinancialAuditLog } from './entities/financial-audit-log.entity';
import { OutboxEvent } from './entities/outbox-event.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([AuditLog, FinancialAuditLog, OutboxEvent]),
  ],
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
