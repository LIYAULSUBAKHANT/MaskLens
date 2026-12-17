import { DatabaseAdapter } from './database-adapter.interface';
import {
  DatabaseAdapterError,
  DatabaseConnectionConfig,
} from './database-adapter.types';
import { MysqlDatabaseAdapter } from './adapters/mysql/mysql.adapter';
import { PostgresDatabaseAdapter } from './adapters/postgres/postgres.adapter';
import { SqliteDatabaseAdapter } from './adapters/sqlite/sqlite.adapter';

/**
 * Instantiates a strongly typed, strictly read-only DatabaseAdapter from validated server configuration.
 * Never accepts untrusted client connection parameters.
 */
export function createDatabaseAdapter(
  config: DatabaseConnectionConfig,
  options: { useSharedBankSingleton?: boolean } = {}
): DatabaseAdapter {
  if (config.readOnly !== true) {
    throw new DatabaseAdapterError(
      'ADAPTER_READ_ONLY_VIOLATION',
      'Database adapters must be configured strictly as READ_ONLY.',
      500
    );
  }

  switch (config.type) {
    case 'sqlite':
      return new SqliteDatabaseAdapter(config, options.useSharedBankSingleton ?? true);
    case 'postgres':
      return new PostgresDatabaseAdapter(config);
    case 'mysql':
      return new MysqlDatabaseAdapter(config);
  }
}
