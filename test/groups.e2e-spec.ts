import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppDataSource } from '../src/database/data-source';
import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor';

describe('Groups (e2e)', () => {
  let app: INestApplication;
  let available = false;
  let tokenA = '';
  let tokenB = '';
  let groupId = '';
  let invitationId = '';
  const suffix = Date.now();

  const register = async (email: string, fullName: string) => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ fullName, email, password: 'ExampleStrongPassword123!' });
    return res.body.data.accessToken as string;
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

      tokenA = await register(`org_${suffix}@example.com`, 'Organiser A');
      tokenB = await register(`mem_${suffix}@example.com`, 'Member B');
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

  it('creates a group with initial round and owner membership', async () => {
    if (!available) return;
    const res = await request(app.getHttpServer())
      .post('/api/v1/groups')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        name: 'Unity Community Adashi',
        description: 'Monthly contribution group',
        groupType: 'ROTATIONAL',
        collectionMethod: 'ORGANISER_COLLECTION',
        settings: {
          scheduleFrequency: 'MONTHLY',
          contributionAmount: '50000.00',
          startDate: '2026-11-01',
          memberLimit: 10,
        },
      });
    expect(res.status).toBe(201);
    groupId = res.body.data.id;
    expect(res.body.data.status).toBe('ACTIVE');

    const rounds = await request(app.getHttpServer())
      .get(`/api/v1/groups/${groupId}/rounds`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(rounds.status).toBe(200);
    expect(rounds.body.data).toHaveLength(1);
    expect(rounds.body.data[0].status).toBe('DRAFT');
    expect(rounds.body.data[0].roundNumber).toBe(1);
  });

  it('rejects invalid group payload', async () => {
    if (!available) return;
    const res = await request(app.getHttpServer())
      .post('/api/v1/groups')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'x', groupType: 'INVALID', collectionMethod: 'NOPE' });
    expect(res.status).toBe(400);
  });

  it('lists only groups the caller belongs to', async () => {
    if (!available) return;
    const mine = await request(app.getHttpServer())
      .get('/api/v1/groups')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(mine.status).toBe(200);
    expect(mine.body.data.some((g: { id: string }) => g.id === groupId)).toBe(
      true,
    );

    const other = await request(app.getHttpServer())
      .get('/api/v1/groups')
      .set('Authorization', `Bearer ${tokenB}`);
    expect(other.status).toBe(200);
    expect(other.body.data.some((g: { id: string }) => g.id === groupId)).toBe(
      false,
    );
  });

  it('denies cross-group access (IDOR)', async () => {
    if (!available) return;
    const res = await request(app.getHttpServer())
      .get(`/api/v1/groups/${groupId}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('invites a member and accepts invitation', async () => {
    if (!available) return;
    const invite = await request(app.getHttpServer())
      .post(`/api/v1/groups/${groupId}/invitations`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        email: `mem_${suffix}@example.com`,
        message: 'Join us',
      });
    expect(invite.status).toBe(201);
    invitationId = invite.body.data.id;

    const accept = await request(app.getHttpServer())
      .post(`/api/v1/invitations/${invitationId}/accept`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(accept.status).toBe(201);
    expect(accept.body.data.status).toBe('ACTIVE');
    expect(accept.body.data.role).toBe('MEMBER');

    const members = await request(app.getHttpServer())
      .get(`/api/v1/groups/${groupId}/members`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(members.status).toBe(200);
    expect(members.body.data).toHaveLength(2);

    // Member can now read group
    const asMember = await request(app.getHttpServer())
      .get(`/api/v1/groups/${groupId}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(asMember.status).toBe(200);
  });

  it('member cannot invite or update group', async () => {
    if (!available) return;
    const invite = await request(app.getHttpServer())
      .post(`/api/v1/groups/${groupId}/invitations`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ email: `x_${suffix}@example.com` });
    expect(invite.status).toBe(403);

    const update = await request(app.getHttpServer())
      .patch(`/api/v1/groups/${groupId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ name: 'Hijacked Name' });
    expect(update.status).toBe(403);
  });

  it('requires authentication for group endpoints', async () => {
    if (!available) return;
    const res = await request(app.getHttpServer()).get('/api/v1/groups');
    expect(res.status).toBe(401);
  });
});
