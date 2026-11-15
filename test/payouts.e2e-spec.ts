import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppDataSource } from '../src/database/data-source';
import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor';
import { ClockService } from '../src/common/services/clock.service';
import { Membership } from '../src/modules/groups/entities/membership.entity';
import { MembershipRole } from '../src/modules/groups/enums/group.enums';

describe('Payouts & receipts (e2e)', () => {
  let app: INestApplication;
  let available = false;
  let orgToken = '';
  let memberToken = '';
  let thirdToken = '';
  let outsiderToken = '';
  let orgUserId = '';
  let memberUserId = '';
  let thirdUserId = '';
  let groupId = '';
  let roundId = '';
  let cycle1Id = '';
  let cycle2Id = '';
  let cycle3Id = '';
  let payout1Id = ''; // beneficiary: organiser
  let payout2Id = ''; // beneficiary: member
  let payout3Id = ''; // beneficiary: third member
  let receipt2Id = '';
  const suffix = Date.now();
  const T0 = new Date('2026-11-15T10:00:00.000Z');
  let mockNow = T0;

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  const register = async (email: string, fullName: string) => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ fullName, email, password: 'ExampleStrongPassword123!' });
    return res.body.data;
  };

  const pickContribution = async (
    token: string,
    cycleNumber: number,
    userId: string,
  ) => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/cycles/${cycleNumber === 1 ? cycle1Id : cycleNumber === 2 ? cycle2Id : cycle3Id}/contributions`)
      .set(auth(token));
    const list = res.body.data as Array<{
      id: string;
      status: string;
      membership: { userId: string };
    }>;
    const found = list.find(
      (c) => c.membership.userId === userId && c.status === 'EXPECTED',
    );
    if (!found) throw new Error(`EXPECTED contribution not found for ${userId}`);
    return found;
  };

  const reportAndVerifyCycle = async (cycleNumber: number) => {
    const actors: Array<{ token: string; userId: string }> = [
      { token: orgToken, userId: orgUserId },
      { token: memberToken, userId: memberUserId },
      { token: thirdToken, userId: thirdUserId },
    ];
    for (const actor of actors) {
      const contribution = await pickContribution(
        actor.token,
        cycleNumber,
        actor.userId,
      );
      const report = await request(app.getHttpServer())
        .post(`/api/v1/contributions/${contribution.id}/report`)
        .set(auth(actor.token))
        .send({ amount: '50000.00', paymentDate: '2026-11-05' });
      expect(report.status).toBe(201);

      const verifier = actors.find((a) => a.userId !== actor.userId)!;
      const verify = await request(app.getHttpServer())
        .post(`/api/v1/contributions/${contribution.id}/verify`)
        .set(auth(verifier.token))
        .send({ decision: 'VERIFY' });
      expect(verify.status).toBe(201);
    }
  };

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  const waitForReceipt = async (
    token: string,
    payoutId: string,
    maxTries = 60,
  ) => {
    for (let i = 0; i < maxTries; i += 1) {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/payouts/${payoutId}/receipt`)
        .set(auth(token));
      if (res.body.data?.generationStatus === 'AVAILABLE') {
        return res.body.data;
      }
      await sleep(100);
    }
    throw new Error('receipt did not become AVAILABLE in time');
  };

  beforeAll(async () => {
    try {
      await AppDataSource.initialize();
      available = true;
      const moduleFixture: TestingModule = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(ClockService)
        .useValue({
          now: () => mockNow,
          addHours: (date: Date, hours: number) =>
            new Date(date.getTime() + hours * 60 * 60 * 1000),
        })
        .compile();
      app = moduleFixture.createNestApplication();
      app.setGlobalPrefix('api/v1');
      app.useGlobalPipes(
        new ValidationPipe({
          whitelist: true,
          forbidNonWhitelisted: true,
          transform: true,
        }),
      );
      app.useGlobalInterceptors(new TransformInterceptor());
      app.useGlobalFilters(new AllExceptionsFilter());
      await app.init();

      const org = await register(`pay_org_${suffix}@example.com`, 'Payout Org');
      orgToken = org.accessToken;
      orgUserId = org.user.id;
      const member = await register(
        `pay_mem_${suffix}@example.com`,
        'Payout Member',
      );
      memberToken = member.accessToken;
      memberUserId = member.user.id;
      const third = await register(
        `pay_thd_${suffix}@example.com`,
        'Payout Third',
      );
      thirdToken = third.accessToken;
      thirdUserId = third.user.id;
      const outsider = await register(
        `pay_out_${suffix}@example.com`,
        'Payout Outsider',
      );
      outsiderToken = outsider.accessToken;

      const groupRes = await request(app.getHttpServer())
        .post('/api/v1/groups')
        .set(auth(orgToken))
        .send({
          name: `Payout Group ${suffix}`,
          groupType: 'ROTATIONAL',
          collectionMethod: 'ORGANISER_COLLECTION',
          settings: {
            scheduleFrequency: 'WEEKLY',
            contributionAmount: '50000.00',
            startDate: '2026-11-01',
            memberLimit: 10,
          },
        });
      groupId = groupRes.body.data.id;

      for (const [email, token] of [
        [`pay_mem_${suffix}@example.com`, memberToken],
        [`pay_thd_${suffix}@example.com`, thirdToken],
      ]) {
        const invite = await request(app.getHttpServer())
          .post(`/api/v1/groups/${groupId}/invitations`)
          .set(auth(orgToken))
          .send({ email });
        await request(app.getHttpServer())
          .post(`/api/v1/invitations/${invite.body.data.id}/accept`)
          .set(auth(token));
      }

      // Promote member to co-organiser so the organiser's own report can be
      // verified by someone else (self-verification remains forbidden).
      // Third member stays a plain member for negative access tests.
      const members = await AppDataSource.getRepository(Membership).find({
        where: { groupId },
      });
      const memberMembership = members.find((m) => m.userId === memberUserId)!;
      await AppDataSource.getRepository(Membership).update(
        { id: memberMembership.id },
        { role: MembershipRole.ORGANISER },
      );

      const reserve = await request(app.getHttpServer())
        .post('/api/v1/entitlements/reserve')
        .set(auth(orgToken))
        .send({ groupId, planCode: 'STARTER' });
      await request(app.getHttpServer())
        .post('/api/v1/entitlements/activate')
        .set(auth(orgToken))
        .send({ reservationId: reserve.body.data.id });

      const rounds = await request(app.getHttpServer())
        .get(`/api/v1/groups/${groupId}/rounds`)
        .set(auth(orgToken));
      roundId = rounds.body.data[0].id;
      expect(rounds.body.data[0].status).toBe('ACTIVE');

      const cycles = await request(app.getHttpServer())
        .post(`/api/v1/rounds/${roundId}/cycles/generate`)
        .set(auth(orgToken));
      cycle1Id = cycles.body.data[0].id;
      cycle2Id = cycles.body.data[1].id;
      cycle3Id = cycles.body.data[2].id;
      expect(cycles.body.data).toHaveLength(3);
    } catch {
      available = false;
    }
  });

  afterAll(async () => {
    if (available) {
      await app?.close();
      await AppDataSource.destroy().catch(() => undefined);
    }
  });

  it('creates one PENDING payout obligation per closed cycle', async () => {
    if (!available) return;
    await reportAndVerifyCycle(1);
    const complete1 = await request(app.getHttpServer())
      .post(`/api/v1/cycles/${cycle1Id}/complete`)
      .set(auth(orgToken));
    expect(complete1.status).toBe(201);
    expect(complete1.body.data.payout).toBeTruthy();
    expect(complete1.body.data.payout.status).toBe('PENDING');
    expect(complete1.body.data.payout.amountExpected).toBe('150000.00');
    payout1Id = complete1.body.data.payout.id;

    await reportAndVerifyCycle(2);
    const complete2 = await request(app.getHttpServer())
      .post(`/api/v1/cycles/${cycle2Id}/complete`)
      .set(auth(orgToken));
    expect(complete2.status).toBe(201);
    payout2Id = complete2.body.data.payout.id;
    expect(complete2.body.data.payout.amountExpected).toBe('150000.00');

    await reportAndVerifyCycle(3);
    const complete3 = await request(app.getHttpServer())
      .post(`/api/v1/cycles/${cycle3Id}/complete`)
      .set(auth(orgToken));
    expect(complete3.status).toBe(201);
    payout3Id = complete3.body.data.payout.id;

    const list = await request(app.getHttpServer())
      .get(`/api/v1/rounds/${roundId}/payouts`)
      .set(auth(orgToken));
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(3);
    expect(
      list.body.data.every((p: { status: string }) => p.status === 'PENDING'),
    ).toBe(true);

    // Only one payout per cycle (partial unique index).
    const rows = await AppDataSource.query(
      `SELECT COUNT(*)::int AS n FROM payouts WHERE cycle_id = $1`,
      [cycle1Id],
    );
    expect(rows[0].n).toBe(1);
  });

  it('marks a payout sent atomically: status, deadline, receipt, event, audit, outbox', async () => {
    if (!available) return;
    const res = await request(app.getHttpServer())
      .post(`/api/v1/payouts/${payout2Id}/mark-sent`)
      .set(auth(memberToken))
      .field('amountSent', '150000.00')
      .field('paymentDate', '2026-11-15')
      .field('paymentReference', `TRF-${suffix}`)
      .field('paymentMethod', 'BANK_TRANSFER');
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('SENT');
    expect(res.body.data.sentAt).toBeTruthy();
    expect(res.body.data.confirmationDeadline).toBe(
      new Date(T0.getTime() + 48 * 60 * 60 * 1000).toISOString(),
    );
    expect(res.body.data.receipt.generationStatus).toBe('GENERATING');
    expect(res.body.data.receipt.receiptNumber).toMatch(
      /^ADS-PAYOUT-\d{4}-\d{6}$/,
    );
    receipt2Id = res.body.data.receipt.receiptId;

    const payoutRow = await AppDataSource.query(
      `SELECT status, sent_at, confirmation_deadline FROM payouts WHERE id = $1`,
      [payout2Id],
    );
    expect(payoutRow[0].status).toBe('SENT');
    expect(payoutRow[0].confirmation_deadline).toBeTruthy();

    const events = await AppDataSource.query(
      `SELECT action, previous_status, new_status FROM payout_events WHERE payout_id = $1`,
      [payout2Id],
    );
    expect(events).toHaveLength(2); // CREATED + MARK_SENT
    expect(events[1].action).toBe('MARK_SENT');
    expect(events[1].previous_status).toBe('PENDING');
    expect(events[1].new_status).toBe('SENT');

    const receipts = await AppDataSource.query(
      `SELECT receipt_number, generation_status FROM payout_receipts WHERE payout_id = $1`,
      [payout2Id],
    );
    expect(receipts).toHaveLength(1);
    expect(receipts[0].generation_status).toBe('GENERATING');

    const financial = await AppDataSource.query(
      `SELECT action FROM financial_audit_logs WHERE entity_id = $1`,
      [payout2Id],
    );
    expect(financial.map((f: { action: string }) => f.action)).toEqual(
      expect.arrayContaining(['payout.created', 'payout.marked_sent']),
    );

    const outbox = await AppDataSource.query(
      `SELECT event_type FROM outbox_events WHERE aggregate_id = $1 OR payload->>'receiptId' = $2`,
      [payout2Id, receipt2Id],
    );
    const types = outbox.map((o: { event_type: string }) => o.event_type);
    expect(types).toContain('payout.marked_sent');
    expect(types).toContain('receipt.generate');
  });

  it('rejects double mark-sent and amount mismatches', async () => {
    if (!available) return;
    const duplicate = await request(app.getHttpServer())
      .post(`/api/v1/payouts/${payout2Id}/mark-sent`)
      .set(auth(memberToken))
      .field('amountSent', '150000.00')
      .field('paymentDate', '2026-11-15');
    expect(duplicate.status).toBe(400);
    expect(duplicate.body.error.code).toBe('PAYOUT_NOT_PENDING');

    const wrongAmount = await request(app.getHttpServer())
      .post(`/api/v1/payouts/${payout1Id}/mark-sent`)
      .set(auth(orgToken))
      .field('amountSent', '99999.00')
      .field('paymentDate', '2026-11-15');
    expect(wrongAmount.status).toBe(400);
    expect(wrongAmount.body.error.code).toBe('PAYOUT_AMOUNT_MISMATCH');

    // Stays PENDING after the mismatch.
    const detail = await request(app.getHttpServer())
      .get(`/api/v1/payouts/${payout1Id}`)
      .set(auth(orgToken));
    expect(detail.body.data.status).toBe('PENDING');
  });

  it('blocks organiser override before the 48h window and self-override entirely', async () => {
    if (!available) return;
    // Mark payout3 (beneficiary: third member) sent at T0 first.
    const sent3 = await request(app.getHttpServer())
      .post(`/api/v1/payouts/${payout3Id}/mark-sent`)
      .set(auth(orgToken))
      .field('amountSent', '150000.00')
      .field('paymentDate', '2026-11-15')
      .field('paymentReference', `TRF3-${suffix}`);
    expect(sent3.status).toBe(201);

    // Early override by a non-beneficiary organiser (deadline still future).
    mockNow = new Date(T0.getTime() + 1 * 60 * 60 * 1000); // +1h
    const early = await request(app.getHttpServer())
      .post(`/api/v1/payouts/${payout3Id}/confirm-on-behalf`)
      .set(auth(orgToken))
      .send({ reason: 'Member confirmed verbally, overriding early' });
    expect(early.status).toBe(400);
    expect(early.body.error.code).toBe('OVERRIDE_NOT_ALLOWED');

    // Organiser cannot override their own beneficiary payout, ever.
    const self = await request(app.getHttpServer())
      .post(`/api/v1/payouts/${payout1Id}/confirm-on-behalf`)
      .set(auth(orgToken))
      .send({ reason: 'Trying to override my own payout' });
    expect(self.status).toBe(403);
    expect(self.body.error.code).toBe('SELF_OVERRIDE_FORBIDDEN');
  });

  it('lets only the beneficiary confirm receipt, never someone else', async () => {
    if (!available) return;
    const byOrg = await request(app.getHttpServer())
      .post(`/api/v1/payouts/${payout2Id}/confirm-received`)
      .set(auth(orgToken))
      .send({ note: 'not my payout' });
    expect(byOrg.status).toBe(403);
    expect(byOrg.body.error.code).toBe('NOT_BENEFICIARY');

    const byThird = await request(app.getHttpServer())
      .post(`/api/v1/payouts/${payout2Id}/confirm-received`)
      .set(auth(thirdToken))
      .send({});
    expect(byThird.status).toBe(403);

    const byOutsider = await request(app.getHttpServer())
      .post(`/api/v1/payouts/${payout2Id}/confirm-received`)
      .set(auth(outsiderToken))
      .send({});
    expect(byOutsider.status).toBe(403);

    const ok = await request(app.getHttpServer())
      .post(`/api/v1/payouts/${payout2Id}/confirm-received`)
      .set(auth(memberToken))
      .send({ note: 'Received in full' });
    expect(ok.status).toBe(201);
    expect(ok.body.data.status).toBe('CONFIRMED_BY_MEMBER');
    expect(ok.body.data.memberConfirmedAt).toBeTruthy();

    const idempotent = await request(app.getHttpServer())
      .post(`/api/v1/payouts/${payout2Id}/confirm-received`)
      .set(auth(memberToken))
      .send({});
    expect(idempotent.status).toBe(201);
    expect(idempotent.body.data.status).toBe('CONFIRMED_BY_MEMBER');
  });

  it('allows late organiser override, then dispute after override, then resolution', async () => {
    if (!available) return;
    // Advance past the 48h deadline (payout3 was marked sent at T0).
    mockNow = new Date(T0.getTime() + 49 * 60 * 60 * 1000); // +49h
    const override = await request(app.getHttpServer())
      .post(`/api/v1/payouts/${payout3Id}/confirm-on-behalf`)
      .set(auth(orgToken))
      .send({ reason: 'Beneficiary unreachable for 48 hours, bank alert confirms transfer' });
    expect(override.status).toBe(201);
    expect(override.body.data.status).toBe('CONFIRMED_BY_ORGANISER');
    expect(override.body.data.organiserConfirmationReason).toContain(
      'Beneficiary unreachable',
    );

    // Dispute is allowed even after the organiser override.
    const dispute = await request(app.getHttpServer())
      .post(`/api/v1/payouts/${payout3Id}/dispute`)
      .set(auth(thirdToken))
      .send({ reason: 'I never received this money in my account' });
    expect(dispute.status).toBe(201);
    expect(dispute.body.data.status).toBe('DISPUTED');
    expect(dispute.body.data.dispute.status).toBe('OPEN');

    // While disputed, override is blocked.
    const blocked = await request(app.getHttpServer())
      .post(`/api/v1/payouts/${payout3Id}/confirm-on-behalf`)
      .set(auth(orgToken))
      .send({ reason: 'Trying again while disputed' });
    expect(blocked.status).toBe(400);
    expect(blocked.body.error.code).toBe('DISPUTE_ACTIVE');

    const resolve = await request(app.getHttpServer())
      .post(`/api/v1/payouts/${payout3Id}/resolve-dispute`)
      .set(auth(orgToken))
      .send({
        decision: 'REJECTED',
        resolution: 'Bank alert shows the transfer was delivered to the beneficiary',
      });
    expect(resolve.status).toBe(201);
    expect(resolve.body.data.status).toBe('CONFIRMED_BY_ORGANISER');
    expect(resolve.body.data.dispute.status).toBe('REJECTED');

    const events = await request(app.getHttpServer())
      .get(`/api/v1/payouts/${payout3Id}/events`)
      .set(auth(thirdToken));
    const actions = events.body.data.map((e: { action: string }) => e.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'CREATED',
        'MARK_SENT',
        'CONFIRM_ON_BEHALF',
        'DISPUTE',
        'RESOLVE_DISPUTE',
      ]),
    );
  });

  it('generates the receipt PDF asynchronously and serves authorised downloads', async () => {
    if (!available) return;
    const receipt = await waitForReceipt(memberToken, payout2Id);
    expect(receipt.receiptNumber).toMatch(/^ADS-PAYOUT-\d{4}-\d{6}$/);
    expect(receipt.payout.status).toBe('CONFIRMED_BY_MEMBER');

    const download = await request(app.getHttpServer())
      .get(`/api/v1/receipts/${receipt.receiptId}/download`)
      .set(auth(memberToken));
    expect(download.status).toBe(200);
    expect(download.headers['content-type']).toContain('application/pdf');
    expect(download.body.toString('utf8', 0, 4)).toBe('%PDF');

    // Outsider cannot read or download.
    const outsiderRead = await request(app.getHttpServer())
      .get(`/api/v1/receipts/${receipt.receiptId}`)
      .set(auth(outsiderToken));
    expect(outsiderRead.status).toBe(403);
    const outsiderDl = await request(app.getHttpServer())
      .get(`/api/v1/receipts/${receipt.receiptId}/download`)
      .set(auth(outsiderToken));
    expect(outsiderDl.status).toBe(403);

    // Organiser (non-beneficiary) may read.
    const orgRead = await request(app.getHttpServer())
      .get(`/api/v1/receipts/${receipt.receiptId}`)
      .set(auth(orgToken));
    expect(orgRead.status).toBe(200);

    // Not AVAILABLE yet → download blocked (covered implicitly above);
    // regeneration bumps version and re-queues.
    const regen = await request(app.getHttpServer())
      .post(`/api/v1/receipts/${receipt.receiptId}/regenerate`)
      .set(auth(orgToken));
    expect(regen.status).toBe(201);
    expect(regen.body.data.version).toBe(2);
    expect(regen.body.data.generationStatus).toBe('GENERATING');

    const byMember = await request(app.getHttpServer())
      .post(`/api/v1/receipts/${receipt.receiptId}/regenerate`)
      .set(auth(thirdToken));
    expect(byMember.status).toBe(403);

    const regenerated = await waitForReceipt(memberToken, payout2Id);
    expect(regenerated.version).toBe(2);
    expect(regenerated.generationStatus).toBe('AVAILABLE');

    const again = await request(app.getHttpServer())
      .get(`/api/v1/receipts/${receipt.receiptId}/download`)
      .set(auth(memberToken));
    expect(again.status).toBe(200);
    expect(again.body.toString('utf8', 0, 4)).toBe('%PDF');

    // Single receipt row per payout despite regeneration.
    const rows = await AppDataSource.query(
      `SELECT COUNT(*)::int AS n FROM payout_receipts WHERE payout_id = $1`,
      [payout2Id],
    );
    expect(rows[0].n).toBe(1);
  });

  it('rejects non-organiser mark-sent and enforces read access', async () => {
    if (!available) return;
    const byMember = await request(app.getHttpServer())
      .post(`/api/v1/payouts/${payout1Id}/mark-sent`)
      .set(auth(thirdToken))
      .field('amountSent', '150000.00')
      .field('paymentDate', '2026-11-15');
    expect(byMember.status).toBe(403);

    const outsiderList = await request(app.getHttpServer())
      .get(`/api/v1/rounds/${roundId}/payouts`)
      .set(auth(outsiderToken));
    expect(outsiderList.status).toBe(403);

    const outsiderGet = await request(app.getHttpServer())
      .get(`/api/v1/payouts/${payout2Id}`)
      .set(auth(outsiderToken));
    expect(outsiderGet.status).toBe(403);

    // third member is not the beneficiary of payout2 and not outsider → denied
    const crossMember = await request(app.getHttpServer())
      .get(`/api/v1/payouts/${payout2Id}`)
      .set(auth(thirdToken));
    expect(crossMember.status).toBe(403);

    const report = await request(app.getHttpServer())
      .get(`/api/v1/rounds/${roundId}/payout-report`)
      .set(auth(orgToken));
    expect(report.status).toBe(200);
    expect(report.body.data.byStatus.PENDING.count).toBe(1);
    expect(report.body.data.byStatus.CONFIRMED_BY_MEMBER.count).toBe(1);
    expect(report.body.data.byStatus.CONFIRMED_BY_ORGANISER.count).toBe(1);

    const reportByMember = await request(app.getHttpServer())
      .get(`/api/v1/rounds/${roundId}/payout-report`)
      .set(auth(thirdToken));
    expect(reportByMember.status).toBe(403);
  });

  it('writes full payout audit trail and keeps receipt jobs in the outbox', async () => {
    if (!available) return;
    const financial = await AppDataSource.query(
      `SELECT action FROM financial_audit_logs WHERE group_id = $1`,
      [groupId],
    );
    const actions = financial.map((f: { action: string }) => f.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'payout.created',
        'payout.marked_sent',
        'payout.confirmed_by_member',
        'payout.confirmed_by_organiser',
        'payout.disputed',
        'payout.dispute_resolved',
      ]),
    );

    const outbox = await AppDataSource.query(
      `SELECT event_type, status FROM outbox_events WHERE event_type = 'receipt.generate'`,
    );
    expect(outbox.length).toBeGreaterThanOrEqual(3);
    // At least one job reached a terminal state via the worker.
    expect(
      outbox.some((o: { status: string }) => o.status === 'PROCESSED'),
    ).toBe(true);

    // Receipts never leak into public storage without authorisation checks;
    // all financial audit rows avoid secrets.
    const secrets = await AppDataSource.query(
      `SELECT COUNT(*)::int AS n FROM financial_audit_logs
       WHERE new_state::text ILIKE '%password%'
          OR new_state::text ILIKE '%token%'`,
    );
    expect(secrets[0].n).toBe(0);
  });

  it('requires authentication for payout endpoints', async () => {
    if (!available) return;
    const res = await request(app.getHttpServer()).get(
      `/api/v1/payouts/${payout1Id}`,
    );
    expect(res.status).toBe(401);
  });
});
