import { z } from "zod";
import { desc } from "drizzle-orm";
import { generateObject } from "ai";
import { TRPCError } from "@trpc/server";
import { createRouter, publicQuery } from "./middleware";
import { createKimiGateway, listModels, classifyAiError, AiMisconfigured, AiUnavailable, ContentRejected } from "./ai/ai-client";
import { getDb } from "./queries/connection";
import { projects } from "@db/schema";
import { authRouter } from "./auth-router";

const styleSchema = z.enum(["watercolor", "urban", "romance", "noir", "retro", "paper", "painted", "cityInk", "delicate", "inkColor"]);
export const storyInput = z.object({
  hint: z.string().max(500),
  title: z.string().max(80),
  tone: z.enum(["电影感", "温柔治愈", "悬疑紧张", "轻松幽默"]),
  style: styleSchema,
  duration: z.number().min(0).max(181),
  panels: z.array(z.object({
    time: z.number(),
    brightness: z.number(),
    warmth: z.number(),
    saturation: z.number(),
    motion: z.number(),
    scene: z.string().max(100).optional(),
    action: z.string().max(100).optional(),
    evidence: z.string().max(100).optional(),
  })).min(1).max(8),
});

export async function generateStory(input: z.infer<typeof storyInput>) {
  const { defaultModelId } = await listModels();
  const gateway = createKimiGateway();
  const visualFacts = input.panels.map((p, i) => `第${i + 1}镜 ${p.time.toFixed(1)}秒：${p.scene || "未识别场景"}；动作：${p.action || "未识别"}；画面依据：${p.evidence || "无"}；亮度${p.brightness.toFixed(2)}，画面变化${p.motion.toFixed(2)}`).join("\n");
  const result = await generateObject({
    model: gateway(defaultModelId),
    schema: z.object({
      title: z.string().min(1).max(24),
      panels: z.array(z.object({
        caption: z.string().min(1).max(55),
        dialogue: z.string().max(0),
        sfx: z.string().max(8),
        shot: z.enum(["远景", "全景", "中景", "近景", "特写", "大特写"]),
      })).length(input.panels.length),
    }),
    prompt: `你是日式手机长漫的分镜编剧。只能根据已经由多模态模型确认的场景、动作、画面依据和用户提示润色分镜，不得添加依据之外的新人物、物体或事件，不得编造对白。严格保持短视频的时间与叙事顺序，用远景、全景、中景、近景、特写、大特写形成节奏，避免连续三格使用同一景别。每格包含一句旁白、一句可选对白、一个可选拟声词；拟声词只在用户提示或画面变化足以支持动作、撞击、雨声、开门等线索时使用，否则留空。对白最长32字，拟声词最长8字，适合格内排版。不能声称看见数值之外的人物、物体或事件，也不能虚构对白识别结果；信息不足时使用含蓄旁白并留空白。避免网文套话。\n视频时长：${input.duration.toFixed(1)}秒\n用户提示：${input.hint || "无"}\n暂定标题：${input.title || "无"}\n叙事语气：${input.tone}\n视觉风格：${input.style}\n${visualFacts}`,
  });
  return result.object;
}

export const appRouter = createRouter({
  ping: publicQuery.query(() => ({ ok: true, ts: Date.now() })),
  auth: authRouter,
  projects: createRouter({
    list: publicQuery.query(async () => getDb().select().from(projects).orderBy(desc(projects.createdAt)).limit(12)),
    save: publicQuery.input(z.object({ title: z.string().min(1).max(80), style: styleSchema, duration: z.number().min(0).max(181), synopsis: z.string().max(500) })).mutation(async ({ input }) => {
      const [result] = await getDb().insert(projects).values({ ...input, duration: input.duration.toFixed(2) }).$returningId();
      return { id: result.id };
    }),
  }),
  story: createRouter({
    generate: publicQuery.input(storyInput).mutation(async ({ input }) => {
      try {
        return await generateStory(input);
      } catch (error) {
        const classified = classifyAiError(error);
        const message = classified instanceof AiUnavailable
          ? "AI 叙事额度暂不可用，已保留本地分镜；请稍后重试"
          : classified instanceof AiMisconfigured
            ? "AI 叙事尚未配置，已保留本地分镜"
            : classified instanceof ContentRejected
              ? "故事提示未通过内容检查，请调整后再试"
              : "AI 叙事暂时不可用，已保留本地分镜；可稍后重试";
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message });
      }
    }),
  }),
});

export type AppRouter = typeof appRouter;
