/**
 * Concurrency check for SplitsService against a real Postgres.
 * Run: DATABASE_URL=postgres://… npm run build && node --test test/split-race.test.js
 * Uses a throwaway database; it deletes the rows it creates.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { PrismaClient } = require('@prisma/client');
const { SplitsService } = require('../dist/src/splits/splits.service');

const prisma = new PrismaClient();
const bus = { emit: async () => {} };
const svc = new SplitsService(prisma, bus);
let owner, perfume, buyers;

before(async () => {
  const tag = Date.now().toString(36);
  owner = await prisma.user.create({ data: { phone: `+90${tag}0`, name: 'Owner' } });
  buyers = await Promise.all(
    [1, 2, 3, 4, 5].map((i) => prisma.user.create({ data: { phone: `+90${tag}${i}`, name: `B${i}` } })),
  );
  perfume = await prisma.perfume.create({
    data: { brand: `Test ${tag}`, name: 'Race', concentration: 'EDP', notes: [] },
  });
});

after(async () => {
  await prisma.$disconnect();
});

async function newSplit(totalVolumeMl = 10, extra = {}) {
  return prisma.split.create({
    data: {
      perfumeId: perfume.id,
      ownerId: owner.id,
      totalVolumeMl,
      bottleSizeMl: 100,
      pricePerMl: '10.00',
      allowedIncrements: [5, 10],
      batchCode: 'B1',
      sourceInfo: 'test',
      closesAt: new Date(Date.now() + 86_400_000),
      ...extra,
    },
  });
}

test('last 10 ml: concurrent joins never over-allocate', async () => {
  const split = await newSplit(10);
  const results = await Promise.allSettled(
    buyers.map((b) => svc.joinSplit(split.id, b.id, { amountMl: 10 })),
  );
  const ok = results.filter((r) => r.status === 'fulfilled');
  const after = await prisma.split.findUnique({ where: { id: split.id } });
  const reqs = await prisma.splitRequest.count({ where: { splitId: split.id } });
  assert.equal(ok.length, 1, 'exactly one buyer gets the last 10 ml');
  assert.equal(after.filledMl, 10, 'filledMl never exceeds the total');
  assert.equal(reqs, 1, 'only one request row exists');
});

test('not enough ml left: the buyer is waitlisted and the entry survives the 409', async () => {
  const split = await newSplit(10);
  await svc.joinSplit(split.id, buyers[0].id, { amountMl: 5 });
  await assert.rejects(
    svc.joinSplit(split.id, buyers[1].id, { amountMl: 10 }),
    (e) => e.status === 409,
  );
  const waiting = await prisma.splitWaitlistEntry.findMany({ where: { splitId: split.id } });
  assert.equal(waiting.length, 1, 'the waitlist entry survives the 409');
  assert.equal(waiting[0].userId, buyers[1].id);
  const after = await prisma.split.findUnique({ where: { id: split.id } });
  assert.equal(after.filledMl, 5, 'the waitlisted buyer took no ml');
});

test('concurrent waitlist joins get unique, ordered places', async () => {
  const split = await newSplit(10);
  await svc.joinSplit(split.id, buyers[0].id, { amountMl: 10 });
  await Promise.all(buyers.slice(1).map((b) => svc.joinWaitlist(split.id, b.id, 5)));
  const waiting = await prisma.splitWaitlistEntry.findMany({
    where: { splitId: split.id },
    orderBy: { position: 'asc' },
  });
  assert.equal(waiting.length, 4);
  assert.deepEqual(waiting.map((w) => w.position), [1, 2, 3, 4], 'positions are unique and in order');
});

test('bottle request: concurrent requests reserve the remainder once', async () => {
  const split = await newSplit(10, { hasBottleLeft: true });
  const results = await Promise.allSettled(
    buyers.slice(0, 3).map((b) => svc.bottleRequest(split.id, b.id, { confirmText: 'ŞİŞE' })),
  );
  const after = await prisma.split.findUnique({ where: { id: split.id } });
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(after.filledMl, 10);
});
