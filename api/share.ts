import { z } from "zod";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { and, count, desc, eq, sql } from "drizzle-orm";
import { comicJobs, comicShares, shareLikes } from "@db/schema";
import { getDb } from "./queries/connection";
import { accountOwnerOf, requireAccountOwner } from "./account-owner";
import { storage } from "./comic-storage";

const frame = z.string().max(85000).regex(/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+=*$/);
const publish = z.object({
  jobId: z.string().uuid(),
  live: z.array(z.object({index: z.number().int().nonnegative(), frames: z.array(frame).min(2).max(10)})).max(4).default([]),
});
const box = z.object({ x:z.number(), y:z.number(), width:z.number(), height:z.number() }).nullish();
const point = z.object({x:z.number(), y:z.number()}).optional();
const panelFields = z.object({
  caption:z.string().max(300), dialogue:z.string().max(300), speaker:z.string().max(100).optional(),
  sfx:z.string().max(40), sfxDisabled:z.boolean().optional(), ambience:z.string().max(200).optional(),
  redrawStatus:z.enum(['complete','degraded','pending','processing']).optional(),
  page:z.number().positive().optional(), layout:z.enum(['full','half','breakout']).optional(),
  dialogueTail:z.enum(['auto','left','right','top','bottom']).optional(),
  overlayPositions:z.object({caption:point, dialogue:point, sfx:point, ambience:point}).optional(),
  faceBox:box, subjectBox:box, keyObjectBox:box,
  metrics:z.object({width:z.number().optional(),height:z.number().optional(),motion:z.number().optional()}).optional(),
  time:z.number(), shot:z.string().max(8).optional(),
});
type Live = z.infer<typeof publish>['live'];

// Only publish what the reader displays. Never trust client asset paths or expose
// transcripts, original stills behind the redraw, owner identifiers or private notes.
export function publicSnapshot(result:Record<string,unknown>, owner:string, live:Live, jobId?:string) {
  const panels = z.array(z.record(z.string(), z.unknown())).min(1).max(200).parse(result.panels);
  return {
    creationMode: result.creationMode === 'redraw' ? 'redraw' : 'faithful',
    style: String(result.style || 'noir').slice(0,20), aiStyle: String(result.aiStyle || 'ghibli').slice(0,20),
    panels: panels.map((p,index) => {
      const key = String(p.styledImageKey || p.imageKey || '');
      if (!key.startsWith('comic/' + owner + '/' + (jobId ? jobId + '/' : '')) || !/^comic\/[\w-]+\/[\w-]+\/[\w-]+\.(jpg|png|webp)$/.test(key))
        throw new Error("INVALID_SHARE_ASSET");
      const frames = p.motionEnabled && live.find(item=>item.index===index)?.frames;
      return { ...panelFields.parse(p), id:'p'+index, styledImageKey:key,
        motionEnabled:!!frames, liveFrames:frames || undefined };
    }),
  };
}
export const shareRoutes = new Hono();
shareRoutes.post("/share", bodyLimit({maxSize:4*1024*1024}), async c=>{
  const owner = accountOwnerOf(c);
  const input = publish.safeParse(await c.req.json());
  if (!input.success) return c.json({error:"Live 内容无效，请减少动态格或改用静态分享"},400);
  const {jobId,live} = input.data;
  const [job] = await getDb().select({result:comicJobs.result,title:comicJobs.title}).from(comicJobs)
    .where(and(eq(comicJobs.ownerKey,owner),eq(comicJobs.id,jobId),eq(comicJobs.status,"complete")));
  if (!job?.result) return c.json({error:"请先保存完整作品"},409);
  let snapshot;
  try { snapshot = publicSnapshot(JSON.parse(job.result),owner,live,jobId); }
  catch { return c.json({error:"漫画图片或文字不完整，请重新保存后分享"},400); }
  const token = crypto.randomUUID().replaceAll("-", "").slice(0,24);
  await getDb().insert(comicShares).values({token,ownerKey:owner,title:job.title,snapshot:JSON.stringify(snapshot)});
  return c.json({token,path:'/?share='+token});
});

const shareByToken = async (token:string) => (await getDb().select().from(comicShares).where(eq(comicShares.token,token)).limit(1))[0];
const likes = async (token:string) => (await getDb().select({n:count()}).from(shareLikes).where(eq(shareLikes.token,token)))[0].n;
shareRoutes.get("/share/:token/asset/:index", async c=>{
  const share = await shareByToken(c.req.param("token"));
  const panel = share && JSON.parse(share.snapshot).panels[Number(c.req.param("index"))];
  const key = panel?.styledImageKey || panel?.imageKey;
  if (!share || !key?.startsWith('comic/'+share.ownerKey+'/') || key.includes('..')) return c.notFound();
  c.header("Cache-Control","private, no-store");
  c.header("X-Content-Type-Options","nosniff");
  c.header("Content-Type",key.endsWith('.png')?'image/png':key.endsWith('.webp')?'image/webp':'image/jpeg');
  return c.body(new Uint8Array(await storage.readFile({fileKey:key})));
});
shareRoutes.get("/share/:token", async c=>{
  const token = c.req.param('token');
  const share = await shareByToken(token);
  if (!share) return c.json({error:"作者已取消分享，或链接无效"},404);
  const data = JSON.parse(share.snapshot);
  const snapshot = publicSnapshot(data,share.ownerKey,[]);
  const reader = await requireAccountOwner(c).catch(()=>null);
  const liked = reader && (await getDb().select().from(shareLikes).where(and(eq(shareLikes.token,token),eq(shareLikes.ownerKey,reader.ownerKey))))[0];
  const panels = snapshot.panels.map((cell,index)=>{
    const panel = panelFields.parse(cell);
    const url = '/api/jobs/share/'+token+'/asset/'+index;
    const liveFrames = z.array(frame).min(2).max(10).safeParse(data.panels[index].liveFrames);
    return {...panel, id:cell.id, image:url,styledImage:url,liveFrames:liveFrames.data, motionEnabled:liveFrames.success};
  });
  await getDb().update(comicShares).set({views:sql`views+1`}).where(eq(comicShares.id,share.id));
  c.header('Cache-Control','no-store');
  return c.json({title:share.title,snapshot:{...snapshot,panels},token,likes:await likes(token),liked:!!liked,views:share.views+1});
});
shareRoutes.post("/share/:token/like", async c=>{
  const token=c.req.param('token');
  const ownerKey=accountOwnerOf(c);
  if (!await shareByToken(token)) return c.json({error:"分享已失效"},404);
  const {liked} = z.object({liked:z.boolean()}).parse(await c.req.json());
  if (liked) await getDb().insert(shareLikes).ignore().values({token,ownerKey});
  else await getDb().delete(shareLikes).where(and(eq(shareLikes.token,token),eq(shareLikes.ownerKey,ownerKey)));
  return c.json({liked,likes:await likes(token)});
});
shareRoutes.get('/published/mine',async c=>{
  const shares = await getDb().select({title:comicShares.title,token:comicShares.token,views:comicShares.views,invites:comicShares.invites,
    likes:sql<number>`(SELECT count(*) FROM comic_share_likes l WHERE l.token=comic_shares.token)`.mapWith(Number)})
    .from(comicShares).where(eq(comicShares.ownerKey,accountOwnerOf(c))).orderBy(desc(comicShares.createdAt));
  return c.json({shares});
});
shareRoutes.delete('/share/:token',async c=>{
  const [res]=await getDb().delete(comicShares).where(and(eq(comicShares.token,c.req.param('token')),eq(comicShares.ownerKey,accountOwnerOf(c))));
  return res.affectedRows ? c.json({ok:true}) : c.json({error:'分享已失效'},404);
});
