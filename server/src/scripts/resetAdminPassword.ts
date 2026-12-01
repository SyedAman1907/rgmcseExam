import bcrypt from 'bcryptjs';
import { prisma } from '../config/prisma.js';
import { logger } from '../config/logger.js';

async function resetAdminPassword() {
  const rawEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const replacementPassword = process.env.NEW_ADMIN_PASSWORD || process.env.ADMIN_PASSWORD || '';

  if (!replacementPassword || replacementPassword.length < 8) {
    console.error('❌ NEW_ADMIN_PASSWORD or ADMIN_PASSWORD (>= 8 characters) is required.');
    process.exit(1);
  }

  const admin = await prisma.user.findFirst({
    where: rawEmail
      ? { role: 'ADMIN', email: { equals: rawEmail, mode: 'insensitive' } }
      : { role: 'ADMIN' },
  });

  if (!admin) {
    console.error('❌ No ADMIN account found in PostgreSQL. Run admin:bootstrap first.');
    process.exit(1);
  }

  const passwordHash = await bcrypt.hash(replacementPassword, 12);

  await prisma.$transaction([
    prisma.user.update({
      where: { id: admin.id },
      data: {
        email: admin.email.toLowerCase(),
        username: admin.email.toLowerCase(),
        passwordHash,
        isActive: true,
      },
    }),
    prisma.refreshToken.updateMany({
      where: { userId: admin.id, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
  ]);

  logger.info({ email: admin.email }, 'Administrator password reset and refresh tokens revoked.');
  await prisma.$disconnect();
}

resetAdminPassword().catch(async (err) => {
  logger.error({ err }, 'Failed to reset administrator password');
  await prisma.$disconnect();
  process.exit(1);
});
