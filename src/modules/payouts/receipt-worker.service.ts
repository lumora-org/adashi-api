import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ReceiptsService } from './receipts.service';

const MAX_ATTEMPTS = 5;

/**
 * Transactional-outbox poller for asynchronous, retryable receipt PDF
 * generation. Picks up PENDING `receipt.generate` events with
 * FOR UPDATE SKIP LOCKED so multiple instances never double-process.
 *
 * Production Phase 10 replaces the poller with a BullMQ/Redis consumer
 * (Redis is not provisioned in the local environment).
 */
@Injectable()
export class ReceiptWorkerService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private readonly logger = new Logger(ReceiptWorkerService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly receiptsService: ReceiptsService,
  ) {}

  onModuleInit(): void {
    if (process.env.RECEIPT_WORKER_ENABLED === 'false') return;
    const interval = Number(process.env.RECEIPT_WORKER_INTERVAL_MS ?? 300);
    this.timer = setInterval(() => void this.tick(), interval);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.processNext();
    } catch (err) {
      this.logger.error(`receipt worker tick failed: ${String(err)}`);
    } finally {
      this.running = false;
    }
  }

  private async processNext(): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      const rows: Array<{ id: string; payload: { receiptId?: string; version?: number } }> =
        await manager.query(
          `SELECT id, payload FROM outbox_events
           WHERE event_type = 'receipt.generate'
             AND status = 'PENDING'
             AND available_at <= now()
           ORDER BY created_at
           FOR UPDATE SKIP LOCKED
           LIMIT 1`,
        );
      if (rows.length === 0) return false;

      const event = rows[0];
      await manager.query(
        `UPDATE outbox_events SET status = 'PROCESSING', attempts = attempts + 1, updated_at = now() WHERE id = $1`,
        [event.id],
      );

      const payload = event.payload ?? {};
      const receiptId = typeof payload.receiptId === 'string' ? payload.receiptId : null;
      const version = typeof payload.version === 'number' ? payload.version : null;
      if (!receiptId || version === null) {
        await manager.query(
          `UPDATE outbox_events SET status = 'FAILED', last_error = 'invalid payload', updated_at = now() WHERE id = $1`,
          [event.id],
        );
        return true;
      }

      try {
        const result = await this.receiptsService.generateForWorker({ receiptId, version });
        if (result === 'missing') {
          await manager.query(
            `UPDATE outbox_events SET status = 'FAILED', last_error = 'receipt missing', updated_at = now() WHERE id = $1`,
            [event.id],
          );
        } else {
          await manager.query(
            `UPDATE outbox_events SET status = 'PROCESSED', processed_at = now(), updated_at = now() WHERE id = $1`,
            [event.id],
          );
        }
      } catch (err) {
        const attempts = await this.currentAttempts(manager, event.id);
        const message = err instanceof Error ? err.message : String(err);
        if (attempts >= MAX_ATTEMPTS) {
          await manager.query(
            `UPDATE outbox_events SET status = 'FAILED', last_error = $2, updated_at = now() WHERE id = $1`,
            [event.id, message],
          );
        } else {
          const backoffSeconds = Math.min(2 ** attempts * 5, 300);
          await manager.query(
            `UPDATE outbox_events
             SET status = 'PENDING',
                 last_error = $2,
                 available_at = now() + ($3 || ' seconds')::interval,
                 updated_at = now()
             WHERE id = $1`,
            [event.id, message, String(backoffSeconds)],
          );
        }
      }
      return true;
    });
  }

  private async currentAttempts(
    manager: { query: (sql: string, params?: unknown[]) => Promise<unknown[]> },
    eventId: string,
  ): Promise<number> {
    const rows = (await manager.query(`SELECT attempts FROM outbox_events WHERE id = $1`, [
      eventId,
    ])) as Array<{ attempts: number }>;
    return Number(rows[0]?.attempts ?? 0);
  }
}
