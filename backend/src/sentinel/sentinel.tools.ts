import { z } from 'zod';
import { verifyAuditChain } from '../modules/audit/audit.service';
import { findColumnClassifications } from '../modules/classification/classification.repository';
import { listSafeAdapterSummaries } from '../modules/database-adapters/database-adapter.registry';
import { findPolicies } from '../modules/policies/policy.repository';
import { getDiscoveredTableColumns, getDiscoveredTables } from '../services/schema-scanner.service';
import { OllamaToolSpec } from './ollama.client';

const ConnectionArgSchema = z.object({
  connectionId: z.string().trim().min(1).max(64).default('saffron_bank'),
});

const OptionalTableFilterArgSchema = z.object({
  connectionId: z.string().trim().min(1).max(64).default('saffron_bank'),
  tableName: z.string().trim().min(1).max(128).optional(),
});

/**
 * Strictly allowlisted, metadata-only tool definitions exposed to SentinelAI.
 * No tool can run SQL, read raw banking rows, access credentials, or mutate policies/RBAC.
 */
export const SENTINEL_ALLOWLISTED_TOOLS: OllamaToolSpec[] = [
  {
    type: 'function',
    function: {
      name: 'list_allowlisted_datasources',
      description:
        'Lists configured MaskLens datasource IDs and database engines without exposing credentials or hosts.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_discovered_schema_summary',
      description:
        'Lists discovered tables and columns (schema metadata only, zero data rows) for a connectionId.',
      parameters: {
        type: 'object',
        required: ['connectionId'],
        properties: {
          connectionId: { type: 'string' },
          tableName: {
            type: 'string',
            description: 'Optional single table name to list detailed columns.',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_classification_summary',
      description:
        'Lists column classification categories, quarantine state, and review statuses for a connectionId (no PII values).',
      parameters: {
        type: 'object',
        required: ['connectionId'],
        properties: {
          connectionId: { type: 'string' },
          tableName: {
            type: 'string',
            description: 'Optional single table name to keep classification summary compact.',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_active_masking_policies',
      description:
        'Lists masking policy bindings (role, table, column, accessType, strategyName) for a connectionId.',
      parameters: {
        type: 'object',
        required: ['connectionId'],
        properties: {
          connectionId: { type: 'string' },
          tableName: {
            type: 'string',
            description: 'Optional single table name to keep policy summary compact.',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_audit_chain_status',
      description:
        'Returns the current SHA-256 audit hash-chain verification status and event sequence count.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
];

const ALLOWED_TOOL_NAMES = new Set(SENTINEL_ALLOWLISTED_TOOLS.map((t) => t.function.name));

export function executeAllowlistedSentinelTool(
  toolName: string,
  rawArgs: Record<string, unknown>
): Record<string, unknown> {
  if (!ALLOWED_TOOL_NAMES.has(toolName)) {
    throw new Error(`Tool "${toolName}" is not in the SentinelAI allowlisted tool registry.`);
  }

  switch (toolName) {
    case 'list_allowlisted_datasources': {
      const summaries = listSafeAdapterSummaries().map((a) => ({
        connectionId: a.connectionId,
        type: a.type,
        defaultSchema: a.defaultSchema,
        readOnlyEnforced: true,
      }));
      return { datasources: summaries };
    }

    case 'get_discovered_schema_summary': {
      if (typeof rawArgs.tableName === 'string' && rawArgs.tableName.trim().length > 0) {
        const parsed = OptionalTableFilterArgSchema.parse(rawArgs);
        const detail = getDiscoveredTableColumns(parsed.tableName!, parsed.connectionId);
        return {
          connectionId: parsed.connectionId,
          tableName: detail.tableName,
          columns: detail.columns.map((c) => ({
            columnName: c.columnName,
            declaredType: c.declaredType,
            isPrimaryKey: c.primaryKeyPosition > 0,
          })),
        };
      }

      const parsed = ConnectionArgSchema.parse(rawArgs);
      const result = getDiscoveredTables(parsed.connectionId);
      return {
        connectionId: parsed.connectionId,
        scanId: result.scanId,
        tables: result.tables.map((t) => ({
          tableName: t.tableName,
          objectType: t.objectType,
          columnCount: t.columnCount,
          primaryKeyColumns: t.primaryKeyColumns,
        })),
      };
    }

    case 'list_classification_summary': {
      const parsed = OptionalTableFilterArgSchema.parse(rawArgs);
      const allRecords = findColumnClassifications({ connectionId: parsed.connectionId });
      const filtered = parsed.tableName
        ? allRecords.filter((c) => c.tableName.toLowerCase() === parsed.tableName!.toLowerCase())
        : allRecords;

      const byClassification: Record<string, number> = {};
      let quarantinedCount = 0;
      for (const c of filtered) {
        byClassification[c.currentClassification] =
          (byClassification[c.currentClassification] ?? 0) + 1;
        if (c.isQuarantined) quarantinedCount += 1;
      }

      // Prioritize sensitive/quarantined columns first and stay compact for local LLM context windows
      const prioritized = [...filtered].sort((a, b) => {
        const score = (c: typeof a) =>
          c.isQuarantined
            ? 3
            : c.currentClassification === 'PII_HIGH'
              ? 2
              : c.currentClassification === 'FINANCIAL_CONFIDENTIAL'
                ? 1
                : 0;
        return score(b) - score(a);
      });

      const limit = parsed.tableName ? 40 : 25;
      return {
        connectionId: parsed.connectionId,
        tableFilter: parsed.tableName ?? null,
        totalColumns: allRecords.length,
        matchedColumns: filtered.length,
        quarantinedCount,
        byClassification,
        truncated: prioritized.length > limit,
        columns: prioritized.slice(0, limit).map((c) => ({
          table: c.tableName,
          col: c.columnName,
          pii: c.piiType,
          cls: c.currentClassification,
          status: c.reviewStatus,
          q: c.isQuarantined,
        })),
      };
    }

    case 'list_active_masking_policies': {
      const parsed = OptionalTableFilterArgSchema.parse(rawArgs);
      const allPolicies = findPolicies({
        connectionId: parsed.connectionId,
        policyStatus: 'ACTIVE',
      });
      const filtered = parsed.tableName
        ? allPolicies.filter((p) => p.tableName.toLowerCase() === parsed.tableName!.toLowerCase())
        : allPolicies;
      const limit = parsed.tableName ? 40 : 25;
      return {
        connectionId: parsed.connectionId,
        tableFilter: parsed.tableName ?? null,
        activePolicyCount: allPolicies.length,
        matchedPolicyCount: filtered.length,
        truncated: filtered.length > limit,
        policies: filtered.slice(0, limit).map((p) => ({
          role: p.roleName,
          table: p.tableName,
          col: p.columnName,
          access: p.accessType,
          strategy: p.maskingStrategy?.strategyName ?? null,
        })),
      };
    }

    case 'get_audit_chain_status': {
      const audit = verifyAuditChain();
      return {
        status: audit.status,
        totalEvents: audit.totalEvents,
        headSequence: audit.headSequence,
      };
    }

    default:
      throw new Error(`Unhandled SentinelAI tool "${toolName}".`);
  }
}
