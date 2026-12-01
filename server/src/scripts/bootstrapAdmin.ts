import { prisma } from '../config/prisma.js';
import { logger } from '../config/logger.js';
import { ensureAdminBootstrapped } from '../services/adminBootstrap.service.js';

async function main() {
  const email = process.env.ADMIN_EMAIL || process.env.BOOTSTRAP_ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD || process.env.BOOTSTRAP_ADMIN_PASSWORD;
  if (!email || !password) {
    console.error('❌ ADMIN_EMAIL and ADMIN_PASSWORD (or BOOTSTRAP_ADMIN_*) are required.');
    process.exit(1);
  }
  await ensureAdminBootstrapped();
  await prisma.$disconnect();
}

main().catch(async (err) => {
  logger.error({ err }, 'Failed to bootstrap administrator');
  await prisma.$disconnect();
  process.exit(1);
});
