import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { neon } from '@neondatabase/serverless';

function loadDevVars(): void {
  const devVarsPath = resolve(process.cwd(), '.dev.vars');
  if (!existsSync(devVarsPath)) return;
  for (const line of readFileSync(devVarsPath, 'utf-8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.+)$/);
    if (match && !process.env[match[1]!]) {
      process.env[match[1]!] = match[2]!.trim().replace(/^["']|["']$/g, '');
    }
  }
}

loadDevVars();

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('DATABASE_URL environment variable is required (or set in .dev.vars).');
  process.exit(1);
}

const sqlPath = resolve(process.cwd(), 'migrations/001_init.sql');
const cleanedSql = readFileSync(sqlPath, 'utf-8').replace(/^\s*--.*$/gm, '');
const statements = cleanedSql
  .split(';')
  .map((s) => s.trim())
  .filter((s) => s.length > 0);

const sql = neon(databaseUrl);

async function main() {
  for (const stmt of statements) {
    await sql.query(stmt);
  }
  console.log(`Applied ${statements.length} SQL statements from migrations/001_init.sql`);
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
