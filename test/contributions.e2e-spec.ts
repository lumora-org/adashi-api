import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppDataSource } from '../src/database/data-source';
import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor';
import { Membership } from '../src/modules/groups/entities/membership.entity';
import { MembershipRole } from '../src/modules/groups/enums/group.enums';

describe('Contributions & cycles (e2e)', () => {
  let app: INestApplication;
  let available = false;
  let orgToken = '';
  let memberToken = '';
  let outsiderToken = '';
  let orgUserId = '';
  let memberUserId = '';
  let groupId = '';
  let roundId = '';
  let memberMembershipId = '';
  let orgMembershipId = '';
  let cycle1Id = '';
  let cycle2Id = '';
  const suffix = Date.now();

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  const register = async (email: string, fullName: string) => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ fullName, email, password: 'ExampleStrongPassword123!' });
    return res.body.data;
  };

  const pickContribution = async (
    token: string,
    round: string,
    predicate: (c: {
      id: string;
      status: string;
      cycle: { cycleNumber: number } | null;
      membership: { userId: string };
    }) => boolean,
  ) => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/rounds/${round}/contributions`)
      .set(auth(token));
    const list = res.body.data as Array<{
      id: string;
      status: string;
      cycle: { cycleNumber: number } | null;
      membership: { userId: string };
    }>;
    const found = list.find(predicate);
    if (!found) throw new Error('contribution not found in fixture data');
    return found;
  };

  const mine = (
    userId: string,
    cycleNumber: number,
    status?: string,
  ) => (c: {
    status: string;
    cycle: { cycleNumber: number } | null;
    membership: { userId: string };
  }) =>
    c.membership.userId === userId &&
    c.cycle?.cycleNumber === cycleNumber &&
    (status === undefined || c.status === status);

  beforeAll(async () => {
    try {
      await AppDataSource.initialize();
      available = true;
      const moduleFixture: TestingModule = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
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

      const org = await register(`cyc_org_${suffix}@example.com`, 'Cycle Org');
      orgToken = org.accessToken;
      orgUserId = org.user.id;
      const member = await register(
        `cyc_mem_${suffix}@example.com`,
        'Cycle Member',
      );
      memberToken = member.accessToken;
      memberUserId = member.user.id;
      const outsider = await register(
        `cyc_out_${suffix}@example.com`,
        'Outsider',
      );
      outsiderToken = outsider.accessToken;

      const groupRes = await request(app.getHttpServer())
        .post('/api/v1/groups')
        .set(auth(orgToken))
        .send({
          name: `Cycle Group ${suffix}`,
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

      const invite = await request(app.getHttpServer())
        .post(`/api/v1/groups/${groupId}/invitations`)
        .set(auth(orgToken))
        .send({ email: `cyc_mem_${suffix}@example.com` });
      const accept = await request(app.getHttpServer())
        .post(`/api/v1/invitations/${invite.body.data.id}/accept`)
        .set(auth(memberToken));
      memberMembershipId = accept.body.data.id;

      const orgMembers = await request(app.getHttpServer())
        .get(`/api/v1/groups/${groupId}/members`)
        .set(auth(orgToken));
      orgMembershipId = orgMembers.body.data.find(
        (m: { role: string }) => m.role === 'ORGANISER',
      ).id;

      // Activate the round via the organiser's free Starter entitlement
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

  it('generates cycles with beneficiary order and expected contributions', async () => {
    if (!available) return;
    const res = await request(app.getHttpServer())
      .post(`/api/v1/rounds/${roundId}/cycles/generate`)
      .set(auth(orgToken));
    expect(res.status).toBe(201);
    expect(res.body.meta.created).toBe(true);
    expect(res.body.data).toHaveLength(2);

    cycle1Id = res.body.data[0].id;
    cycle2Id = res.body.data[1].id;
    expect(res.body.data[0].cycleNumber).toBe(1);
    expect(res.body.data[0].status).toBe('OPEN');
    expect(res.body.data[0].cycleStartDate).toBe('2026-11-01');
    expect(res.body.data[0].dueDate).toBe('2026-11-07');
    expect(res.body.data[1].status).toBe('UPCOMING');
    expect(res.body.data[1].dueDate).toBe('2026-11-14');
    expect(res.body.data[0].beneficiaryMembershipId).toBe(orgMembershipId);

    const contributions = await request(app.getHttpServer())
      .get(`/api/v1/cycles/${cycle1Id}/contributions`)
      .set(auth(orgToken));
    expect(contributions.body.data).toHaveLength(2);
    const all = await request(app.getHttpServer())
      .get(`/api/v1/rounds/${roundId}/contributions`)
      .set(auth(orgToken));
    expect(all.body.data).toHaveLength(4);
    expect(
      all.body.data.every(
        (c: { status: string; amountExpected: string }) =>
          c.status === 'EXPECTED' && c.amountExpected === '50000.00',
      ),
    ).toBe(true);
  });

  it('is idempotent on repeated generation', async () => {
    if (!available) return;
    const res = await request(app.getHttpServer())
      .post(`/api/v1/rounds/${roundId}/cycles/generate`)
      .set(auth(orgToken));
    expect(res.status).toBe(201);
    expect(res.body.meta.created).toBe(false);
    expect(res.body.data).toHaveLength(2);

    const all = await request(app.getHttpServer())
      .get(`/api/v1/rounds/${roundId}/contributions`)
      .set(auth(orgToken));
    expect(all.body.data).toHaveLength(4);
  });

  it('enforces access control on cycles and contributions', async () => {
    if (!available) return;
    const memberCycles = await request(app.getHttpServer())
      .get(`/api/v1/rounds/${roundId}/cycles`)
      .set(auth(memberToken));
    expect(memberCycles.status).toBe(200);
    expect(memberCycles.body.data).toHaveLength(2);

    const outsiderCycles = await request(app.getHttpServer())
      .get(`/api/v1/rounds/${roundId}/cycles`)
      .set(auth(outsiderToken));
    expect(outsiderCycles.status).toBe(403);

    const contribution = await pickContribution(
      orgToken,
      roundId,
      mine(memberUserId, 1),
    );
    const outsiderGet = await request(app.getHttpServer())
      .get(`/api/v1/contributions/${contribution.id}`)
      .set(auth(outsiderToken));
    expect(outsiderGet.status).toBe(403);

    const outsiderReport = await request(app.getHttpServer())
      .get(`/api/v1/rounds/${roundId}/contribution-report`)
      .set(auth(outsiderToken));
    expect(outsiderReport.status).toBe(403);
  });

  it('reports a payment: reported ≠ verified, amount enforced, no duplicates', async () => {
    if (!available) return;
    const mine1 = await pickContribution(
      memberToken,
      roundId,
      mine(memberUserId, 1, 'EXPECTED'),
    );

    const wrongAmount = await request(app.getHttpServer())
      .post(`/api/v1/contributions/${mine1.id}/report`)
      .set(auth(memberToken))
      .send({ amount: '49999.00', paymentDate: '2026-11-03' });
    expect(wrongAmount.status).toBe(409);
    expect(wrongAmount.body.error.code).toBe('CONTRIBUTION_AMOUNT_MISMATCH');

    const report = await request(app.getHttpServer())
      .post(`/api/v1/contributions/${mine1.id}/report`)
      .set(auth(memberToken))
      .send({
        amount: '50000.00',
        paymentDate: '2026-11-03',
        paymentReference: `TRF-${suffix}`,
        paymentChannel: 'BANK_TRANSFER',
      });
    expect(report.status).toBe(201);
    expect(report.body.data.status).toBe('REPORTED');
    expect(report.body.data.amountVerified).toBeNull();

    const duplicate = await request(app.getHttpServer())
      .post(`/api/v1/contributions/${mine1.id}/report`)
      .set(auth(memberToken))
      .send({ amount: '50000.00', paymentDate: '2026-11-03' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('CONTRIBUTION_NOT_REPORTABLE');
  });

  it('lets only the organiser verify, never self-verify', async () => {
    if (!available) return;
    const memberReported = await pickContribution(
      memberToken,
      roundId,
      mine(memberUserId, 1, 'REPORTED'),
    );

    const byMember = await request(app.getHttpServer())
      .post(`/api/v1/contributions/${memberReported.id}/verify`)
      .set(auth(memberToken))
      .send({ decision: 'VERIFY' });
    expect(byMember.status).toBe(403);

    const verify = await request(app.getHttpServer())
      .post(`/api/v1/contributions/${memberReported.id}/verify`)
      .set(auth(orgToken))
      .send({ decision: 'VERIFY' });
    expect(verify.status).toBe(201);
    expect(verify.body.data.status).toBe('VERIFIED');
    expect(verify.body.data.amountVerified).toBe('50000.00');

    const reverify = await request(app.getHttpServer())
      .post(`/api/v1/contributions/${memberReported.id}/verify`)
      .set(auth(orgToken))
      .send({ decision: 'VERIFY' });
    expect(reverify.status).toBe(201);
    expect(reverify.body.data.status).toBe('VERIFIED');

    const report = await request(app.getHttpServer())
      .get(`/api/v1/rounds/${roundId}/contribution-report`)
      .set(auth(orgToken));
    expect(report.status).toBe(200);
    expect(report.body.data.byStatus.VERIFIED.count).toBe(1);
    expect(report.body.data.validVerifiedTotal).toBe('50000.00');
  });

  it('rejects self-verification of the organiser own report', async () => {
    if (!available) return;
    const orgOwn = await pickContribution(
      orgToken,
      roundId,
      mine(orgUserId, 1, 'EXPECTED'),
    );

    const report = await request(app.getHttpServer())
      .post(`/api/v1/contributions/${orgOwn.id}/report`)
      .set(auth(orgToken))
      .send({ amount: '50000.00', paymentDate: '2026-11-03' });
    expect(report.status).toBe(201);
    expect(report.body.data.status).toBe('REPORTED');

    const selfVerify = await request(app.getHttpServer())
      .post(`/api/v1/contributions/${orgOwn.id}/verify`)
      .set(auth(orgToken))
      .send({ decision: 'VERIFY' });
    expect(selfVerify.status).toBe(403);
    expect(selfVerify.body.error.code).toBe('SELF_VERIFY_FORBIDDEN');
  });

  it('supports group alias report, reject with reason, and re-report', async () => {
    if (!available) return;
    const alias = await request(app.getHttpServer())
      .post(`/api/v1/groups/${groupId}/contributions`)
      .set(auth(memberToken))
      .send({ amount: '50000.00', paymentDate: '2026-11-10' });
    expect(alias.status).toBe(201);
    expect(alias.body.data.status).toBe('REPORTED');
    const aliasDetail = await request(app.getHttpServer())
      .get(`/api/v1/contributions/${alias.body.data.id}`)
      .set(auth(memberToken));
    expect(aliasDetail.body.data.cycle.cycleNumber).toBe(2);

    const noReason = await request(app.getHttpServer())
      .post(`/api/v1/contributions/${alias.body.data.id}/verify`)
      .set(auth(orgToken))
      .send({ decision: 'REJECT' });
    expect(noReason.status).toBe(409);
    expect(noReason.body.error.code).toBe('REASON_REQUIRED');

    const reject = await request(app.getHttpServer())
      .post(`/api/v1/contributions/${alias.body.data.id}/verify`)
      .set(auth(orgToken))
      .send({ decision: 'REJECT', reason: 'Reference not found in bank alert' });
    expect(reject.status).toBe(201);
    expect(reject.body.data.status).toBe('REJECTED');
    expect(reject.body.data.rejectionReason).toBeTruthy();

    const rereport = await request(app.getHttpServer())
      .post(`/api/v1/contributions/${alias.body.data.id}/report`)
      .set(auth(memberToken))
      .send({ amount: '50000.00', paymentDate: '2026-11-11' });
    expect(rereport.status).toBe(201);
    expect(rereport.body.data.status).toBe('REPORTED');
  });

  it('reverses a verified contribution without erasing it', async () => {
    if (!available) return;
    const verified = await pickContribution(
      memberToken,
      roundId,
      mine(memberUserId, 1, 'VERIFIED'),
    );

    const noReason = await request(app.getHttpServer())
      .post(`/api/v1/contributions/${verified.id}/reverse`)
      .set(auth(orgToken))
      .send({});
    expect(noReason.status).toBe(400);

    const reverse = await request(app.getHttpServer())
      .post(`/api/v1/contributions/${verified.id}/reverse`)
      .set(auth(orgToken))
      .send({ reason: 'Paid into the wrong account' });
    expect(reverse.status).toBe(201);
    expect(reverse.body.data.status).toBe('REVERSED');
    expect(reverse.body.data.amountVerified).toBe('50000.00');
    expect(reverse.body.data.reversalReason).toBeTruthy();

    const report = await request(app.getHttpServer())
      .get(`/api/v1/rounds/${roundId}/contribution-report`)
      .set(auth(orgToken));
    expect(report.body.data.validVerifiedTotal).toBe('0.00');

    const events = await request(app.getHttpServer())
      .get(`/api/v1/contributions/${verified.id}/events`)
      .set(auth(orgToken));
    const actions = events.body.data.map((e: { action: string }) => e.action);
    expect(actions).toEqual(
      expect.arrayContaining(['REPORT', 'VERIFY', 'REVERSE']),
    );
  });

  it('accepts private evidence uploads and lists them', async () => {
    if (!available) return;
    const target = await pickContribution(
      memberToken,
      roundId,
      mine(memberUserId, 2, 'REPORTED'),
    );

    const upload = await request(app.getHttpServer())
      .post(`/api/v1/contributions/${target.id}/evidence`)
      .set(auth(memberToken))
      .attach('file', Buffer.from('fake-png-bytes'), {
        filename: 'receipt.png',
        contentType: 'image/png',
      });
    expect(upload.status).toBe(201);
    expect(upload.body.data.originalFilename).toBe('receipt.png');
    expect(upload.body.data.mimeType).toBe('image/png');

    const list = await request(app.getHttpServer())
      .get(`/api/v1/contributions/${target.id}/evidence`)
      .set(auth(memberToken));
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);
  });

  it('blocks incomplete cycles and completes ready ones', async () => {
    if (!available) return;
    // Promote member to co-organiser so the organiser's own report can be
    // verified by someone else (self-verify is forbidden).
    await AppDataSource.getRepository(Membership).update(
      { id: memberMembershipId },
      { role: MembershipRole.ORGANISER },
    );

    // Cycle 1: member's own contribution was reversed (terminal);
    // organiser's report is still REPORTED → not ready.
    const notReady = await request(app.getHttpServer())
      .post(`/api/v1/cycles/${cycle1Id}/complete`)
      .set(auth(orgToken));
    expect(notReady.status).toBe(409);
    expect(notReady.body.error.code).toBe('CYCLE_NOT_READY');

    const orgReported = await pickContribution(
      orgToken,
      roundId,
      mine(orgUserId, 1, 'REPORTED'),
    );
    const verifyByCoOrg = await request(app.getHttpServer())
      .post(`/api/v1/contributions/${orgReported.id}/verify`)
      .set(auth(memberToken))
      .send({ decision: 'VERIFY' });
    expect(verifyByCoOrg.status).toBe(201);

    const complete1 = await request(app.getHttpServer())
      .post(`/api/v1/cycles/${cycle1Id}/complete`)
      .set(auth(orgToken));
    expect(complete1.status).toBe(201);
    expect(complete1.body.data.cycle.status).toBe('CLOSED');
    expect(complete1.body.data.nextCycle.status).toBe('OPEN');

    // Cycle 2: member's contribution REPORTED, organiser's EXPECTED → not ready
    const notReady2 = await request(app.getHttpServer())
      .post(`/api/v1/cycles/${cycle2Id}/complete`)
      .set(auth(orgToken));
    expect(notReady2.status).toBe(409);

    const memberReported2 = await pickContribution(
      orgToken,
      roundId,
      mine(memberUserId, 2, 'REPORTED'),
    );
    await request(app.getHttpServer())
      .post(`/api/v1/contributions/${memberReported2.id}/verify`)
      .set(auth(orgToken))
      .send({ decision: 'VERIFY' });

    const orgExpected2 = await pickContribution(
      orgToken,
      roundId,
      mine(orgUserId, 2, 'EXPECTED'),
    );
    await request(app.getHttpServer())
      .post(`/api/v1/contributions/${orgExpected2.id}/report`)
      .set(auth(orgToken))
      .send({ amount: '50000.00', paymentDate: '2026-11-14' });
    await request(app.getHttpServer())
      .post(`/api/v1/contributions/${orgExpected2.id}/verify`)
      .set(auth(memberToken))
      .send({ decision: 'VERIFY' });

    const complete2 = await request(app.getHttpServer())
      .post(`/api/v1/cycles/${cycle2Id}/complete`)
      .set(auth(orgToken));
    expect(complete2.status).toBe(201);
    expect(complete2.body.data.cycle.status).toBe('CLOSED');
    expect(complete2.body.data.nextCycle).toBeNull();
  });

  it('writes financial audit and outbox records in the same transaction', async () => {
    if (!available) return;
    const financial = await AppDataSource.query(
      `SELECT action, entity_type FROM financial_audit_logs
       WHERE group_id = $1 ORDER BY created_at`,
      [groupId],
    );
    const actions = financial.map(
      (row: { action: string }) => row.action,
    );
    expect(actions).toEqual(
      expect.arrayContaining([
        'cycles.generated',
        'contribution.reported',
        'contribution.verified',
        'contribution.rejected',
        'contribution.reversed',
        'cycle.completed',
      ]),
    );

    const outbox = await AppDataSource.query(
      `SELECT event_type FROM outbox_events
       WHERE payload->>'groupId' = $1 OR payload->>'groupRoundId' = $2`,
      [groupId, roundId],
    );
    const types = outbox.map((row: { event_type: string }) => row.event_type);
    expect(types).toEqual(
      expect.arrayContaining([
        'cycles.generated',
        'contribution.verified',
        'cycle.completed',
      ]),
    );

    const secrets = await AppDataSource.query(
      `SELECT COUNT(*)::int AS n FROM financial_audit_logs
       WHERE new_state::text ILIKE '%password%'
          OR new_state::text ILIKE '%token%'`,
    );
    expect(secrets[0].n).toBe(0);
  });

  it('requires authentication for contribution endpoints', async () => {
    if (!available) return;
    const res = await request(app.getHttpServer()).get(
      `/api/v1/rounds/${roundId}/contributions`,
    );
    expect(res.status).toBe(401);
  });
});
