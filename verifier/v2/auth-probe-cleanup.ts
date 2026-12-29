import { and, eq } from 'drizzle-orm'
import { comicJobs, creditEntries, creditSettlements, users, wallets } from '@db/schema'
import { getDb } from '../../api/queries/connection'

const probeUnionId = 'local:shengman_auth_probe'

async function cleanup() {
  const db = getDb()
  const [user] = await db.select().from(users).where(eq(users.unionId, probeUnionId)).limit(1)
  if (!user) {
    console.log(JSON.stringify({ probeFound: false, cleaned: true }))
    return
  }
  if (user.name !== 'shengman_auth_probe') throw new Error('Refusing to clean a non-probe account')
  if (user.ownerKey) {
    await db.delete(comicJobs).where(eq(comicJobs.ownerKey, user.ownerKey))
    const [wallet] = await db.select().from(wallets).where(eq(wallets.visitorKey, user.ownerKey)).limit(1)
    if (wallet) {
      await db.delete(creditEntries).where(eq(creditEntries.walletId, wallet.id))
      await db.delete(creditSettlements).where(eq(creditSettlements.walletId, wallet.id))
      await db.delete(wallets).where(eq(wallets.id, wallet.id))
    }
  }
  await db.delete(users).where(and(eq(users.id, user.id), eq(users.unionId, probeUnionId)))
  console.log(JSON.stringify({ probeFound: true, cleaned: true }))
}

void cleanup().then(() => process.exit(0)).catch(error => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
