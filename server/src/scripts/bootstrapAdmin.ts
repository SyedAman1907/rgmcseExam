import bcrypt from 'bcryptjs';
import { prisma } from '../config/prisma.js';
import { logger } from '../config/logger.js';

async function bootstrapAdmin() {
  const email = process.env.BOOTSTRAP_ADMIN_EMAIL;
  const username = process.env.BOOTSTRAP_ADMIN_USERNAME || 'admin';
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
  const fullName = process.env.BOOTSTRAP_ADMIN_NAME || 'Examination Controller';

  if (!email || !password) {
    console.error(
      '❌ BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD environment variables are required.'
    );
    process.exit(1);
  }

  if (password.length < 12) {
    console.error('❌ BOOTSTRAP_ADMIN_PASSWORD must be at least 12 characters.');
    process.exit(1);
  }

  const existingAdmin = await prisma.user.findFirst({
    where: { role: 'ADMIN' },
  });

  if (existingAdmin) {
    logger.info({ username: existingAdmin.username }, 'Administrator account already exists.');
    await prisma.$disconnect();
    return;
  }

  const passwordHash = await bcrypt.hash(password, 12);

  const admin = await prisma.user.create({
    data: {
      email: email.toLowerCase(),
      username,
      passwordHash,
      fullName,
      role: 'ADMIN',
      department: 'Computer Science and Engineering',
      isActive: true,
    },
  });

  logger.info({ id: admin.id, username: admin.username }, 'Administrator bootstrapped successfully.');
  await prisma.$disconnect();
}

bootstrapAdmin().catch(async (err) => {
  logger.error({ err }, 'Failed to bootstrap administrator');
  await prisma.$disconnect();
  process.exit(1);
});
