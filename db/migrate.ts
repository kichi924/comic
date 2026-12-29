import 'dotenv/config'
import { resolve } from 'node:path'
import { createConnection } from 'mysql2/promise'
import { drizzle } from 'drizzle-orm/mysql2'
import { migrate } from 'drizzle-orm/mysql2/migrator'

// Run intentionally from the release package, never on a web request.
if (!process.env.DATABASE_URL) throw new Error('请配置 DATABASE_URL')
const connection = await createConnection(process.env.DATABASE_URL)
try {
  await migrate(drizzle(connection), { migrationsFolder: resolve(import.meta.dirname, 'migrations') })
  console.log('生漫数据库迁移完成')
} finally {
  await connection.end()
}
