import path from 'node:path';
import dotenv from 'dotenv';
import { closeDatabases } from '../../config/database';
import { initializeMetadataDatabase } from '../../config/metadata';
import { provisionUser } from './auth.service';

dotenv.config({ path: path.resolve(__dirname, '../../..', '.env') });

async function main(): Promise<void> {
  const username = process.env.MASKLENS_ADMIN_USERNAME?.trim();
  const email = process.env.MASKLENS_ADMIN_EMAIL?.trim();
  const password = process.env.MASKLENS_ADMIN_PASSWORD;

  if (!username || !email || !password) {
    console.error(
      '[MaskLens] Missing required environment variables: MASKLENS_ADMIN_USERNAME, MASKLENS_ADMIN_EMAIL, MASKLENS_ADMIN_PASSWORD.'
    );
    process.exit(1);
  }

  try {
    initializeMetadataDatabase();
    const created = await provisionUser({
      username,
      email,
      password,
      isAdmin: true,
      accountStatus: 'ACTIVE',
    });
    console.log(
      `[MaskLens] Provisioned admin account id=${created.id} username=${created.username} status=${created.accountStatus}`
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Provisioning failed';
    console.error(`[MaskLens] Admin provisioning error: ${msg}`);
    process.exitCode = 1;
  } finally {
    closeDatabases();
  }
}

void main();
