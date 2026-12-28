import { z } from "zod";
import { storage } from "./lib/storage";
import { assertGeneratedImageContent } from "./image-content";

export const redrawInput = z.object({
  style: z.enum(["ghibli", "hojo", "toriyama", "american", "vermilion"]),
  scene: z.string().max(120),
  action: z.string().max(120),
  expression: z.string().max(80).default(""),
  composition: z.string().max(120).default(""),
  shot: z.string().max(12).default("中景"),
  characters: z.string().max(500).default(""),
  visualMood: z.string().max(120).default(""),
  bubbleSpace: z.enum(["左上", "右上"]).default("右上"),
  panelIndex: z.number().int().min(1).max(75).default(1),
  panelCount: z.number().int().min(1).max(75).default(1),
  panelId: z.string().max(100).optional(),
  image: z.string().startsWith("data:image/").optional(),
  imageKey: z.string().max(500).optional(),
  identityReferenceKeys: z.array(z.string().max(500)).max(2).default([]),
}).refine(value => Boolean(value.image || value.imageKey), { message: "缺少参考画面" });

// 六个可观察维度固定为同一母版：线条、上色、色彩、光影、细节密度、比例与镜头感。
// 作者方向只转译为视觉特征，不把作者名字当作唯一提示。
const directions = {
  ghibli: "【线条】细而自然的深棕手绘线，轮廓略有笔压变化。【上色】透明水彩叠色与轻微纸张颗粒。【色板】奶油黄#F2D69B、叶绿#6E9B78、天空蓝#86BCD4、暖棕#725744。【光影】柔和自然光、通透暗部。【细节】温润人物、手绘生活道具与自然背景，中等细节密度。【比例与镜头】自然人体比例、亲近而富生活气息的视角，非照片感。",
  hojo: "【线条】清楚俐落的黑墨线，脸部与服装褶皱精细。【上色】细腻赛璐璐上色与少量柔和渐变。【色板】靛蓝#283B63、酒红#713643、暖灰#B0A39A、肤色#E6B99E。【光影】电影式单侧光与明确的明暗分区。【细节】都会建筑、服装材质和人物五官高精度。【比例与镜头】写实成年人体、精致五官、时尚都市构图，保持解剖稳定。",
  toriyama: "【线条】简洁、有弹性且有力的黑色轮廓。【上色】明快平涂与少量速度线。【色板】橙黄#F2A33C、天蓝#47A8D8、草绿#68A957、米白#F5E6C8。【光影】清晰的两阶明暗。【细节】删去琐碎纹理，动作轮廓优先。【比例与镜头】生动而富有弹性的造型、鲜活表情、明确动作剪影，肢体结构稳定。",
  american: "【线条】粗细变化明显的粗墨线与重黑块。【上色】受控半色调网点、平涂与少量印刷错位质感。【色板】深青#123D46、砖红#9E4638、米金#D8B77A、墨黑#111111。【光影】戏剧化明暗、单侧硬光和深色阴影。【细节】主体高细节、背景大胆负空间。【比例与镜头】写实而有力量的构图和动态透视，避免超级英雄模板姿势。",
  vermilion: "【线条】粗犷自信的黑色轮廓与锐利速度线。【上色】高饱和平涂、丝网印刷颗粒和少量网点。【色板】朱红#D92D25为主色，奶油白#F4E7CE、纯黑#15110F、少量明黄#F2BD36。【光影】强反差色块而非柔和渐变。【细节】删去背景杂讯，人物与动作轮廓醒目。【比例与镜头】动态对角线、大面积朱红留白、流行漫画海报感，主体脸和手完整。",
};

async function directReferenceUrl(key: string) {
  const signed = await storage.getPresignedUrl({ key });
  // 平台门面 URL 会 302 到对象存储；部分图像上游不跟随重定向，必须在服务端解析后再提交。
  const response = await fetch(signed.url, { redirect: "manual", signal: AbortSignal.timeout(20_000) });
  await response.body?.cancel().catch(() => undefined);
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get("location");
    if (!location) throw new Error("参考图重定向缺少目标地址");
    return { url: new URL(location, signed.url).href, redirected: true, facadeStatus: response.status };
  }
  if (!response.ok) throw new Error(`参考图地址检查失败（HTTP ${response.status}）`);
  return { url: signed.url, redirected: false, facadeStatus: response.status };
}

type MediaPayload = {
  is_success?: boolean;
  error?: string | { message?: string };
  media?: { url?: string };
  result?: { user?: Array<{ text?: string }>; media?: { url?: string } };
  data?: { media?: { url?: string } };
};

export type RedrawPhaseEvent = { stage: "reference" | "upstream" | "retry" | "download" | "validated", status: "started" | "completed" | "failed", durationMs?: number, detail?: Record<string, string | number | boolean | null | undefined> };

export async function redrawPanel(input: z.infer<typeof redrawInput>, onPhase?: (event: RedrawPhaseEvent) => Promise<void>) {
  const startedAt = Date.now();
  const emit = async (event: RedrawPhaseEvent) => {
    try { await onPhase?.(event); } catch { /* 日志不阻断本格生成 */ }
  };
  let referenceKey = input.imageKey;
  if (!referenceKey) {
    const referenceStarted = Date.now();
    await emit({ stage: "reference", status: "started", detail: { reused: false } });
    const bytes = Buffer.from(input.image!.split(",")[1], "base64");
    const saved = await storage.uploadFile({ fileContent: bytes, fileName: `comic/reference-${crypto.randomUUID()}.jpg`, contentType: "image/jpeg" });
    referenceKey = saved.key;
    await emit({ stage: "reference", status: "completed", durationMs: Date.now() - referenceStarted, detail: { reused: false, bytes: bytes.length } });
  } else {
    await emit({ stage: "reference", status: "completed", detail: { reused: true } });
  }
  // 已保存的候选图直接签名复用，断点续作不再上传同一张参考图。
  const reference = await directReferenceUrl(referenceKey);
  const identityReferences = await Promise.all(input.identityReferenceKeys.map(key => directReferenceUrl(key)));
  await emit({ stage: "reference", status: "completed", detail: { reused: Boolean(input.imageKey), redirectResolved: reference.redirected, facadeStatus: reference.facadeStatus, identityReferences: identityReferences.length } });
  const baseUrl = process.env.KIMI_AGENTGW_BASE_URL;
  const apiKey = process.env.KIMI_AGENTGW_API_KEY;
  if (!baseUrl || !apiKey) throw new Error("图像生成服务未配置");
  let response: Response | undefined;
  let payload: MediaPayload = {};
  // 上游媒体服务偶发暂时不可用；同一参考图只重试一次，避免重复上传和重复扣费。
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const attemptStarted = Date.now();
    await emit({ stage: "upstream", status: "started", detail: { attempt: attempt + 1, panelIndex: input.panelIndex, identityReferences: identityReferences.length } });
    response = await fetch(`${baseUrl.replace(/\/$/, "")}/tools`, {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ method: "generate_image", params: {
        description: [
          `【共享视觉母版】${directions[input.style]}整组${input.panelCount}格必须沿用同一套线条、上色、色板与光影语言；本格是第${input.panelIndex}格。只转换绘画风格并优化原图，不承担编剧、导演或补写剧情的任务。`,
          `【角色一致性锚点】${input.characters || "严格沿用参考图中的主体外观"}。${identityReferences.length ? "除当格画面外，附加的是同作品固定的脸部、原片肤色与上半身服饰参考；先核对人物身份，再绘制本格。" : "原片未提供可确认的人脸参考，不得自行虚构人物锚点。"}同一角色跨格必须保持相同脸型、五官比例、发型、发色、肤色、服装款式与服装颜色，不交换角色特征，不随分镜改变年龄、妆容或服装。只能绘制参考图和本格事实中已经出现的人物、动物与物品，不得增加任何新人物、旁观者、路人、替身或关键道具；人物数量、身份和关系不得改变。`,
          `【故事与环境】${input.scene}。整组环境氛围：${input.visualMood || "沿用参考画面的天气、时间和光线"}。`,
          `【有限画面优化】只输出一个完整漫画画面，不是多格拼图。严格沿用第一张原片参考图的构图与时刻；仅允许提升清晰度、让既有主体适度居中、将既有侧脸自然转为正脸、补全被边缘截断的既有头脸或身体，以及按所选风格绘制。${input.shot}；${input.composition || "保持原图主体位置，只做必要居中与完整裁切"}。在${input.bubbleSpace}尽量保留低细节区域，但不得为留白而移动或删除关键人物和物品。`,
          `【原片动作】${input.action}。${input.expression || "保持原图可观察表情"}。不得改变姿势、视线所指向的对象、手部接触、动作进度、人物关系或事件顺序，不新增反应和微表演。`,
          "【事实唯一依据】第一张原片参考图是本格事实唯一依据，后续固定人物参考只约束同一人物的脸型、原片肤色、发型与服饰，不能覆盖本格动作、姿势、背景、人物数量或物品。严格保持原图人物数量、菜品和餐具数量、物品状态、动作与手部接触；延展画面只能延续可见背景、桌面和服饰，不得新增事件、人物、菜品、餐具或关键物品。画面中禁止任何文字、字母、对白、气泡、旁白框、分镜边框、水印和标志；不要照片感、3D塑料感、人物重复、肢体畸形、多余手指。", 
        ].join("\n"),
        version: "v2", size: "1152x864", background: "IMAGE_BACKGROUND_OPAQUE", reference_image_urls: [reference.url, ...identityReferences.map(item => item.url)],
      } }),
      signal: AbortSignal.timeout(180000),
    });
    const raw = await response.text();
    try { payload = JSON.parse(raw) as MediaPayload; }
    catch { payload = { is_success: false, error: `图像服务返回异常（HTTP ${response.status}）` }; }
    const upstreamMessage = typeof payload.error === "string" ? payload.error : payload.error?.message;
    await emit({ stage: "upstream", status: response.ok && payload.is_success !== false ? "completed" : "failed", durationMs: Date.now() - attemptStarted, detail: { attempt: attempt + 1, httpStatus: response.status, responseCharacters: raw.length, upstreamMessage: upstreamMessage?.slice(0, 240) || null } });
    const temporary = response.status === 429 || response.status >= 500 || /temporarily unavailable|timeout|timed out|稍后|暂时/i.test(upstreamMessage || "");
    if (attempt === 0 && temporary) {
      await emit({ stage: "retry", status: "started", detail: { attempt: attempt + 1, delayMs: 900 } });
      await new Promise(resolve => setTimeout(resolve, 900));
      continue;
    }
    break;
  }
  if (!response) throw new Error("图像生成服务未响应");
  if (!response.ok || payload.is_success === false) {
    const message = typeof payload.error === "string" ? payload.error : payload.error?.message;
    if (/temporarily unavailable/i.test(message || "")) throw new Error("AI 图像服务暂时不可用，已自动重试但仍未恢复；当前作品已保留，请稍后重试或改用原影漫画化");
    throw new Error(message || `图像生成失败（HTTP ${response.status}）`);
  }
  let resolved = payload;
  const inner = payload.result?.user?.[0]?.text;
  if (inner) {
    try { resolved = JSON.parse(inner) as MediaPayload; }
    catch { throw new Error("图像服务响应内容不完整"); }
  }
  const url = resolved.media?.url || payload.media?.url || payload.result?.media?.url || payload.data?.media?.url;
  if (!url) throw new Error("图像服务未返回画面");
  const downloadStarted = Date.now();
  await emit({ stage: "download", status: "started" });
  const generated = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!generated.ok) {
    await emit({ stage: "download", status: "failed", durationMs: Date.now() - downloadStarted, detail: { httpStatus: generated.status } });
    throw new Error("生成画面下载失败");
  }
  const contentType = (generated.headers.get("content-type") || "image/jpeg").split(";")[0];
  if (!/^image\/(jpeg|png|webp)$/.test(contentType)) throw new Error("图像服务返回了无法识别的图片格式");
  if (contentType === "image/webp") throw new Error("图像服务返回格式暂不支持内容校验，本格未保存");
  const bytes = Buffer.from(await generated.arrayBuffer());
  await emit({ stage: "download", status: "completed", durationMs: Date.now() - downloadStarted, detail: { bytes: bytes.length, contentType } });
  assertGeneratedImageContent(bytes, contentType);
  await emit({ stage: "validated", status: "completed", durationMs: Date.now() - startedAt, detail: { bytes: bytes.length, contentType } });
  return `data:${contentType};base64,${bytes.toString("base64")}`;
}
