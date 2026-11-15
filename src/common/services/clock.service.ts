import { Injectable } from '@nestjs/common';

/**
 * Injectable server clock. Financial deadlines (e.g. the 48-hour payout
 * confirmation window) must always read time from here so tests can
 * advance time without waiting.
 */
@Injectable()
export class ClockService {
  now(): Date {
    return new Date();
  }

  addHours(date: Date, hours: number): Date {
    return new Date(date.getTime() + hours * 60 * 60 * 1000);
  }
}
