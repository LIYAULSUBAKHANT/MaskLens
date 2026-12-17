import { Request, Response } from 'express';
import { DatabasesHealthStatus, getDatabasesHealth } from '../services/database.service';

interface DatabaseHealthApiResponse {
  success: boolean;
  databases: DatabasesHealthStatus;
}

export function getDatabaseHealth(
  _req: Request,
  res: Response<DatabaseHealthApiResponse>
): void {
  const databases = getDatabasesHealth();
  const allHealthy = databases.bank.connected && databases.metadata.connected;

  res.status(allHealthy ? 200 : 503).json({
    success: allHealthy,
    databases,
  });
}
