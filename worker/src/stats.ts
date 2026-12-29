import type { Env } from './types';

/** Cloudflare 免费套餐额度（与 wrangler.toml 中的资源对应） */
export const QUOTA = {
  requestsPerDay: 100_000,
  d1StorageBytes: 5 * 1024 ** 3,
  d1RowsReadPerDay: 5_000_000,
  d1RowsWrittenPerDay: 100_000,
  r2StorageBytes: 10 * 1024 ** 3,
} as const;

// 与 worker/wrangler.toml 中的绑定一致
const D1_DATABASE_ID = 'b97fe08a-1360-4e0c-ac5b-03da6c50027a';
const R2_BUCKET_NAME = 'edgepad-files';
const SCRIPT_NAME = 'edgepad-api';

export interface UsageStats {
  requestsToday: number;
  d1RowsReadToday: number;
  d1RowsWrittenToday: number;
  d1StorageBytes: number;
  r2StorageBytes: number;
  r2ObjectCount: number;
}

interface GraphqlResponse {
  data?: {
    viewer?: {
      accounts?: Array<{
        workersInvocationsAdaptive?: Array<{ sum?: { requests?: number } }>;
        d1AnalyticsAdaptiveGroups?: Array<{ sum?: { rowsRead?: number; rowsWritten?: number } }>;
        r2StorageAdaptiveGroups?: Array<{ max?: { objectCount?: number; payloadSize?: number } }>;
      }>;
    };
  };
  errors?: Array<{ message?: string }>;
}

/**
 * 经 Cloudflare 官方 API 拉取用量（GraphQL Analytics + D1 REST）。
 * 未配置 CF_API_TOKEN / CF_ACCOUNT_ID 时返回 null。
 */
export async function fetchUsageStats(env: Env): Promise<UsageStats | null> {
  if (!env.CF_API_TOKEN || !env.CF_ACCOUNT_ID) return null;
  const headers = {
    Authorization: `Bearer ${env.CF_API_TOKEN}`,
    'Content-Type': 'application/json',
  };

  // UTC 当日界（Cloudflare 免费额度按 UTC 日重置）
  const now = new Date();
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const dateStr = dayStart.toISOString().slice(0, 10);
  const hourAgo = new Date(now.getTime() - 3600_000);

  const query = `query UsageStats(
    $accountTag: string!
    $from: Time
    $to: Time
    $date: Date
    $databaseId: string
    $bucketName: string
    $scriptName: string
  ) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        workersInvocationsAdaptive(limit: 100, filter: { datetime_geq: $from, datetime_leq: $to, scriptName: $scriptName }) {
          sum { requests }
        }
        d1AnalyticsAdaptiveGroups(limit: 100, filter: { date_geq: $date, date_leq: $date, databaseId: $databaseId }) {
          sum { rowsRead rowsWritten }
        }
        r2StorageAdaptiveGroups(limit: 1, filter: { datetime_geq: $from, datetime_leq: $to, bucketName: $bucketName }, orderBy: [datetime_DESC]) {
          max { objectCount payloadSize }
          dimensions { datetime }
        }
      }
    }
  }`;

  const gqlRes = await fetch('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      query,
      variables: {
        accountTag: env.CF_ACCOUNT_ID,
        from: dayStart.toISOString(),
        to: now.toISOString(),
        date: dateStr,
        databaseId: D1_DATABASE_ID,
        bucketName: R2_BUCKET_NAME,
        scriptName: SCRIPT_NAME,
      },
    }),
  });
  if (!gqlRes.ok) throw new Error(`Cloudflare GraphQL HTTP ${gqlRes.status}`);
  const gql = (await gqlRes.json()) as GraphqlResponse;
  if (gql.errors?.length) throw new Error(gql.errors[0]?.message ?? 'Cloudflare GraphQL error');
  const account = gql.data?.viewer?.accounts?.[0];

  const requestsToday = (account?.workersInvocationsAdaptive ?? []).reduce(
    (acc, g) => acc + (g.sum?.requests ?? 0), 0,
  );
  const d1 = (account?.d1AnalyticsAdaptiveGroups ?? []).reduce(
    (acc, g) => ({
      rowsRead: acc.rowsRead + (g.sum?.rowsRead ?? 0),
      rowsWritten: acc.rowsWritten + (g.sum?.rowsWritten ?? 0),
    }),
    { rowsRead: 0, rowsWritten: 0 },
  );
  const r2Max = account?.r2StorageAdaptiveGroups?.[0]?.max;

  // D1 存储大小走 REST API（GraphQL 的 d1Storage 数据集未在文档公开示例中）
  const d1Res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/d1/database/${D1_DATABASE_ID}`,
    { headers },
  );
  let d1StorageBytes = 0;
  if (d1Res.ok) {
    const d1Info = (await d1Res.json()) as { result?: { file_size?: number | null } };
    d1StorageBytes = d1Info.result?.file_size ?? 0;
  }

  return {
    requestsToday,
    d1RowsReadToday: d1.rowsRead,
    d1RowsWrittenToday: d1.rowsWritten,
    d1StorageBytes,
    r2StorageBytes: r2Max?.payloadSize ?? 0,
    r2ObjectCount: r2Max?.objectCount ?? 0,
  };
}
