import { createClient, type Client } from "npm:@libsql/client@0.17.4/web";

export const DAILY_RETENTION_DAYS = 90;
export const MONTHLY_RETENTION_MONTHS = 24;

const DAILY_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS request_metrics_daily (
    metric_date TEXT NOT NULL,
    path TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    utm_source TEXT NOT NULL,
    request_count INTEGER NOT NULL CHECK (request_count >= 0),
    PRIMARY KEY (metric_date, path, resource_type, utm_source)
  )
`;

const MONTHLY_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS request_metrics_monthly (
    metric_month TEXT NOT NULL,
    path TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    utm_source TEXT NOT NULL,
    request_count INTEGER NOT NULL CHECK (request_count >= 0),
    PRIMARY KEY (metric_month, path, resource_type, utm_source)
  )
`;

const ROLLUP_SQL = `
  INSERT INTO request_metrics_monthly (
    metric_month,
    path,
    resource_type,
    utm_source,
    request_count
  )
  SELECT
    substr(metric_date, 1, 7),
    path,
    resource_type,
    utm_source,
    SUM(request_count)
  FROM request_metrics_daily
  WHERE metric_date < ?
  GROUP BY substr(metric_date, 1, 7), path, resource_type, utm_source
  ON CONFLICT (metric_month, path, resource_type, utm_source)
  DO UPDATE SET request_count = request_metrics_monthly.request_count + excluded.request_count
`;

const DELETE_ROLLED_UP_DAILY_SQL = `
  DELETE FROM request_metrics_daily
  WHERE metric_date < ?
`;

const DELETE_EXPIRED_MONTHLY_SQL = `
  DELETE FROM request_metrics_monthly
  WHERE metric_month < ?
`;

export function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function getRetentionCutoffs(now = new Date()): {
  daily: string;
  monthly: string;
} {
  const dailyCutoff = new Date(now);
  dailyCutoff.setUTCDate(dailyCutoff.getUTCDate() - DAILY_RETENTION_DAYS);
  const monthlyCutoff = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth() - MONTHLY_RETENTION_MONTHS,
      1,
    ),
  );

  return {
    daily: toIsoDate(dailyCutoff),
    monthly: toIsoDate(monthlyCutoff).slice(0, 7),
  };
}

export async function rollupMetrics(
  db: Pick<Client, "batch">,
  now = new Date(),
): Promise<{ dailyDeleted: number; monthlyDeleted: number }> {
  const cutoffs = getRetentionCutoffs(now);
  const results = await db.batch(
    [
      { sql: DAILY_TABLE_SQL, args: [] },
      { sql: MONTHLY_TABLE_SQL, args: [] },
      { sql: ROLLUP_SQL, args: [cutoffs.daily] },
      { sql: DELETE_ROLLED_UP_DAILY_SQL, args: [cutoffs.daily] },
      { sql: DELETE_EXPIRED_MONTHLY_SQL, args: [cutoffs.monthly] },
    ],
    "write",
  );

  return {
    dailyDeleted: results[3]?.rowsAffected ?? 0,
    monthlyDeleted: results[4]?.rowsAffected ?? 0,
  };
}

async function main(): Promise<void> {
  const url = Deno.env.get("BUNNY_DATABASE_URL");
  const authToken = Deno.env.get("BUNNY_DATABASE_AUTH_TOKEN");

  if (!url || !authToken) {
    throw new Error(
      "BUNNY_DATABASE_URL and BUNNY_DATABASE_AUTH_TOKEN must be set.",
    );
  }

  const db = createClient({ url, authToken });
  const cutoffs = getRetentionCutoffs();
  const result = await rollupMetrics(db);

  console.log(
    `Metrics rollup completed. Daily data before ${cutoffs.daily} was rolled up and removed; monthly data before ${cutoffs.monthly} was removed. ` +
      `Deleted ${result.dailyDeleted} daily rows and ${result.monthlyDeleted} monthly rows.`,
  );
}

if (import.meta.main) {
  await main();
}
