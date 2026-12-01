import bcrypt from 'bcryptjs';
import { prisma } from '../config/prisma.js';
import { logger } from '../config/logger.js';

export async function ensureAdminBootstrapped(): Promise<{
  created: boolean;
  email?: string;
}> {
  const rawEmail = process.env.ADMIN_EMAIL || process.env.BOOTSTRAP_ADMIN_EMAIL || '';
  const password = process.env.ADMIN_PASSWORD || process.env.BOOTSTRAP_ADMIN_PASSWORD || '';
  const fullName =
    (process.env.ADMIN_NAME || process.env.BOOTSTRAP_ADMIN_NAME || 'Examination Controller').trim();
  const department =
    (process.env.ADMIN_DEPARTMENT || 'Computer Science and Engineering').trim();

  const normalizedEmail = rawEmail.trim().toLowerCase();
  if (!normalizedEmail || !password) {
    logger.warn('Admin bootstrap skipped: ADMIN_EMAIL or ADMIN_PASSWORD is not configured.');
    return { created: false };
  }

  if (password.length < 8) {
    logger.error('Admin bootstrap aborted: ADMIN_PASSWORD must be at least 8 characters.');
    return { created: false };
  }

  const existingAdmin = await prisma.user.findFirst({
    where: { role: 'ADMIN' },
    select: { id: true, email: true, username: true, isActive: true },
  });

  if (existingAdmin) {
    logger.info(
      { email: existingAdmin.email, isActive: existingAdmin.isActive },
      'Administrator account already exists; skipping password overwrite.'
    );
    return { created: false, email: existingAdmin.email };
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const admin = await prisma.user.create({
    data: {
      email: normalizedEmail,
      username: normalizedEmail,
      passwordHash,
      fullName,
      role: 'ADMIN',
      department,
      designation: 'Controller of Examinations',
      isActive: true,
    },
    select: { id: true, email: true, username: true },
  });

  logger.info({ id: admin.id, email: admin.email }, 'Administrator bootstrapped successfully.');
  return { created: true, email: admin.email };
}
