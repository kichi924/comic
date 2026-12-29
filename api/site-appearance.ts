import { z } from 'zod'
import { eq } from 'drizzle-orm'
import { adminEvents, siteAppearance } from '@db/schema'
import { DEFAULT_SITE_SKIN, isSiteSkin, SITE_SKIN_NAMES, SITE_SKINS } from '@contracts/site-skins'
import { getDb } from './queries/connection'
import { adminQuery } from './middleware'

export async function websiteSkin() {
  const [current] = await getDb().select({ skin: siteAppearance.skin })
    .from(siteAppearance).where(eq(siteAppearance.scope, 'website')).limit(1)
  return { skin: isSiteSkin(current?.skin) ? current.skin : DEFAULT_SITE_SKIN }
}

export const appearanceProcedures = {
  siteSkin: adminQuery.query(() => websiteSkin()),
  saveSiteSkin: adminQuery.input(z.object({ skin: z.enum(SITE_SKINS) }).strict())
    .mutation(async ({ ctx, input }) => getDb().transaction(async tx => {
      const { skin } = input
      await tx.insert(siteAppearance).values({scope:'website',skin})
        .onDuplicateKeyUpdate({ set: { skin } })
      await tx.insert(adminEvents).values({
        requestId: crypto.randomUUID(), actorId: ctx.user.id, action:'siteSkin',
        reason:'设置全站默认皮肤为「' + SITE_SKIN_NAMES[skin] + '」',
      })
      return { skin }
    })),
}
