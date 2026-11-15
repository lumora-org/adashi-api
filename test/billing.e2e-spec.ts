import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppDataSource } from '../src/database/data-source';
import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor';
import { User } from '../src/modules/users/entities/user.entity';
import { PlatformRole } from '../src/modules/users/enums/user.enums';

describe('Billing & entitlements (e2e)', () => {
  let app: INestApplication;
  let available = false;
  let orgToken = '';
  let otherToken = '';
  let financeToken = '';
  let orgUserId = '';
  const suffix = Date.now();

  const register = async (email: string, fullName: string) => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ fullName, email, password: 'ExampleStrongPassword123!' });
    return res.body.data;
  };

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  const createGroup = async (token: string, name: string) => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/groups')
      .set(auth(token))
      .send({
        name,
        groupType: 'ROTATIONAL',
        collectionMethod: 'ORGANISER_COLLECTION',
        settings: { scheduleFrequency: 'MONTHLY', contributionAmount: '50000.00' },
      });
    return res.body.data as { id: string };
  };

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

      const org = await register(`bill_org_${suffix}@example.com`, 'Bill Org');
      orgToken = org.accessToken;
      orgUserId = org.user.id;

      const other = await register(`bill_other_${suffix}@example.com`, 'Other');
      otherToken = other.accessToken;

      const fin = await register(`bill_fin_${suffix}@example.com`, 'Finance User');
      await AppDataSource.getRepository(User).update(
        { id: fin.user.id },
        { platformRole: PlatformRole.PLATFORM_FINANCE },
      );
      const finLogin = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({
          email: `bill_fin_${suffix}@example.com`,
          password: 'ExampleStrongPassword123!',
        });
      financeToken = finLogin.body.data.accessToken;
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

  it('lists active plans with configurable seeded prices', async () => {
    if (!available) return;
    const res = await request(app.getHttpServer())
      .get('/api/v1/billing/plans')
      .set(auth(orgToken));
    expect(res.status).toBe(200);
    const codes = res.body.data.map((p: { code: string }) => p.code);
    expect(codes).toEqual(
      expect.arrayContaining(['STARTER', 'STANDARD', 'PREMIUM']),
    );
    const starter = res.body.data.find(
      (p: { code: string }) => p.code === 'STARTER',
    );
    expect(starter.price).toBe('1000.00');
    expect(starter.memberLimit).toBe(10);
  });

  it('creates a purchase with plan price snapshot and idempotency', async () => {
    if (!available) return;
    const group = await createGroup(orgToken, `Bill Group A ${suffix}`);
    const idem = `idem-${suffix}-1`;

    const first = await request(app.getHttpServer())
      .post('/api/v1/billing/purchases')
      .set(auth(orgToken))
      .set('Idempotency-Key', idem)
      .send({ groupId: group.id, planCode: 'STARTER' });
    expect(first.status).toBe(201);
    expect(first.body.data.amountDue).toBe('1000.00');
    expect(first.body.data.status).toBe('PENDING');

    const replay = await request(app.getHttpServer())
      .post('/api/v1/billing/purchases')
      .set(auth(orgToken))
      .set('Idempotency-Key', idem)
      .send({ groupId: group.id, planCode: 'STARTER' });
    expect(replay.status).toBe(201);
    expect(replay.body.data.id).toBe(first.body.data.id);

    const dup = await request(app.getHttpServer())
      .post('/api/v1/billing/purchases')
      .set(auth(orgToken))
      .send({ groupId: group.id, planCode: 'STARTER' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('PURCHASE_ALREADY_PENDING');
  });

  it('reports payment, denies non-finance verify, finance verifies and activates round', async () => {
    if (!available) return;
    const group = await createGroup(orgToken, `Bill Group B ${suffix}`);
    const purchaseRes = await request(app.getHttpServer())
      .post('/api/v1/billing/purchases')
      .set(auth(orgToken))
      .send({ groupId: group.id, planCode: 'STARTER' });
    const purchaseId = purchaseRes.body.data.id;

    const wrongAmount = await request(app.getHttpServer())
      .post(`/api/v1/billing/purchases/${purchaseId}/payments`)
      .set(auth(orgToken))
      .send({ amount: '999.00', paymentMethod: 'TRANSFER' });
    expect(wrongAmount.status).toBe(409);
    expect(wrongAmount.body.error.code).toBe('PAYMENT_AMOUNT_MISMATCH');

    const report = await request(app.getHttpServer())
      .post(`/api/v1/billing/purchases/${purchaseId}/payments`)
      .set(auth(orgToken))
      .send({
        amount: '1000.00',
        paymentMethod: 'TRANSFER',
        paymentReference: `TRF-${suffix}`,
      });
    expect(report.status).toBe(201);
    expect(report.body.data.purchase.status).toBe('PAYMENT_REPORTED');

    const asUser = await request(app.getHttpServer())
      .post(`/api/v1/admin/billing/group-purchases/${purchaseId}/verify`)
      .set(auth(orgToken))
      .send({});
    expect(asUser.status).toBe(403);

    const verify = await request(app.getHttpServer())
      .post(`/api/v1/admin/billing/group-purchases/${purchaseId}/verify`)
      .set(auth(financeToken))
      .send({});
    expect(verify.status).toBe(201);
    expect(verify.body.data.status).toBe('PAID');

    const rounds = await request(app.getHttpServer())
      .get(`/api/v1/groups/${group.id}/rounds`)
      .set(auth(orgToken));
    expect(rounds.body.data[0].status).toBe('ACTIVE');

    const reverify = await request(app.getHttpServer())
      .post(`/api/v1/admin/billing/group-purchases/${purchaseId}/verify`)
      .set(auth(financeToken))
      .send({});
    expect(reverify.status).toBe(201);
    expect(reverify.body.data.status).toBe('PAID');
  });

  it('denies cross-user purchase access (IDOR)', async () => {
    if (!available) return;
    const group = await createGroup(orgToken, `Bill Group C ${suffix}`);
    const purchaseRes = await request(app.getHttpServer())
      .post('/api/v1/billing/purchases')
      .set(auth(orgToken))
      .send({ groupId: group.id, planCode: 'STARTER' });
    const purchaseId = purchaseRes.body.data.id;

    const res = await request(app.getHttpServer())
      .get(`/api/v1/billing/purchases/${purchaseId}`)
      .set(auth(otherToken));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('computes upgrade difference from paid amount', async () => {
    if (!available) return;
    const group = await createGroup(orgToken, `Bill Group D ${suffix}`);
    const purchaseRes = await request(app.getHttpServer())
      .post('/api/v1/billing/purchases')
      .set(auth(orgToken))
      .send({ groupId: group.id, planCode: 'STARTER' });
    const purchaseId = purchaseRes.body.data.id;

    // Upgrade before payment is paid → 409
    const early = await request(app.getHttpServer())
      .post(`/api/v1/billing/purchases/${purchaseId}/upgrade`)
      .set(auth(orgToken))
      .send({ targetPlanCode: 'STANDARD' });
    expect(early.status).toBe(409);

    await request(app.getHttpServer())
      .post(`/api/v1/billing/purchases/${purchaseId}/payments`)
      .set(auth(orgToken))
      .send({ amount: '1000.00', paymentMethod: 'TRANSFER' });
    const verify = await request(app.getHttpServer())
      .post(`/api/v1/admin/billing/group-purchases/${purchaseId}/verify`)
      .set(auth(financeToken))
      .send({});
    expect(verify.status).toBe(201);

    const upgrade = await request(app.getHttpServer())
      .post(`/api/v1/billing/purchases/${purchaseId}/upgrade`)
      .set(auth(orgToken))
      .send({ targetPlanCode: 'STANDARD' });
    expect(upgrade.status).toBe(201);
    expect(upgrade.body.data.amountDue).toBe('1000.00');
    expect(upgrade.body.data.purchaseType).toBe('UPGRADE');
    expect(upgrade.body.data.previousPlanId).toBeTruthy();

    const dupUpgrade = await request(app.getHttpServer())
      .post(`/api/v1/billing/purchases/${purchaseId}/upgrade`)
      .set(auth(orgToken))
      .send({ targetPlanCode: 'PREMIUM' });
    expect(dupUpgrade.status).toBe(409);
    expect(dupUpgrade.body.error.code).toBe('UPGRADE_ALREADY_PENDING');
  });

  it('reserves and consumes the one-time free Starter entitlement exactly once', async () => {
    if (!available) return;
    const group = await createGroup(orgToken, `Free Group ${suffix}`);

    const me = await request(app.getHttpServer())
      .get('/api/v1/entitlements/me')
      .set(auth(orgToken));
    expect(me.status).toBe(200);
    expect(me.body.data.status).toBe('AVAILABLE');
    expect(me.body.data.userId).toBe(orgUserId);

    const wrongPlan = await request(app.getHttpServer())
      .post('/api/v1/entitlements/reserve')
      .set(auth(orgToken))
      .send({ groupId: group.id, planCode: 'PREMIUM' });
    expect(wrongPlan.status).toBe(409);
    expect(wrongPlan.body.error.code).toBe('ENTITLEMENT_WRONG_PLAN');

    const reserve = await request(app.getHttpServer())
      .post('/api/v1/entitlements/reserve')
      .set(auth(orgToken))
      .send({ groupId: group.id, planCode: 'STARTER' });
    expect(reserve.status).toBe(201);
    expect(reserve.body.data.status).toBe('RESERVED');
    const reservationId = reserve.body.data.id;

    // Second group cannot reserve while first reservation is valid
    const group2 = await createGroup(orgToken, `Free Group 2 ${suffix}`);
    const otherReserve = await request(app.getHttpServer())
      .post('/api/v1/entitlements/reserve')
      .set(auth(orgToken))
      .send({ groupId: group2.id, planCode: 'STARTER' });
    expect(otherReserve.status).toBe(409);
    expect(otherReserve.body.error.code).toBe('FREE_ENTITLEMENT_RESERVED');

    // Releasing a still-valid reservation is refused
    const earlyRelease = await request(app.getHttpServer())
      .post('/api/v1/entitlements/release')
      .set(auth(orgToken))
      .send({ reservationId });
    expect(earlyRelease.status).toBe(409);
    expect(earlyRelease.body.error.code).toBe('RESERVATION_STILL_VALID');

    const activate = await request(app.getHttpServer())
      .post('/api/v1/entitlements/activate')
      .set(auth(orgToken))
      .send({ reservationId });
    expect(activate.status).toBe(201);
    expect(activate.body.data.entitlement.status).toBe('USED');

    const rounds = await request(app.getHttpServer())
      .get(`/api/v1/groups/${group.id}/rounds`)
      .set(auth(orgToken));
    expect(rounds.body.data[0].status).toBe('ACTIVE');

    const again = await request(app.getHttpServer())
      .post('/api/v1/entitlements/reserve')
      .set(auth(orgToken))
      .send({ groupId: group2.id, planCode: 'STARTER' });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('FREE_ENTITLEMENT_ALREADY_USED');

    const reactivate = await request(app.getHttpServer())
      .post('/api/v1/entitlements/activate')
      .set(auth(orgToken))
      .send({ reservationId });
    expect(reactivate.status).toBe(409);
    expect(reactivate.body.error.code).toBe('FREE_ENTITLEMENT_ALREADY_USED');
  });

  it('requires authentication for billing endpoints', async () => {
    if (!available) return;
    const res = await request(app.getHttpServer()).get('/api/v1/billing/plans');
    expect(res.status).toBe(401);
  });
});
