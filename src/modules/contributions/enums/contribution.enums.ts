export enum ContributionStatus {
  EXPECTED = 'EXPECTED',
  REPORTED = 'REPORTED',
  VERIFIED = 'VERIFIED',
  REJECTED = 'REJECTED',
  OVERDUE = 'OVERDUE',
  REVERSED = 'REVERSED',
}

export enum ContributionType {
  ROTATIONAL = 'ROTATIONAL',
  TARGET_BASED = 'TARGET_BASED',
}

export enum CycleStatus {
  UPCOMING = 'UPCOMING',
  OPEN = 'OPEN',
  CLOSED = 'CLOSED',
  CANCELLED = 'CANCELLED',
}

export enum ScheduleFrequency {
  DAILY = 'DAILY',
  WEEKLY = 'WEEKLY',
  BIWEEKLY = 'BIWEEKLY',
  EVERY_THREE_WEEKS = 'EVERY_THREE_WEEKS',
  MONTHLY = 'MONTHLY',
}

export const SCHEDULE_INTERVAL_DAYS: Record<
  Exclude<ScheduleFrequency, ScheduleFrequency.MONTHLY>,
  number
> = {
  [ScheduleFrequency.DAILY]: 1,
  [ScheduleFrequency.WEEKLY]: 7,
  [ScheduleFrequency.BIWEEKLY]: 14,
  [ScheduleFrequency.EVERY_THREE_WEEKS]: 21,
};
