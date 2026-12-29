import { sql } from "drizzle-orm";
import { getDb } from "../api/queries/connection";

// No built-in credentials or grants. Confirm the migrated account table is available.
await getDb().execute(sql`SELECT id FROM users LIMIT 0`);
console.log("Database ready. No default users added.");
process.exit(0);
