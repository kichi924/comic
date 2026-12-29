import { createRouter, publicQuery } from "./middleware";
import { authRouter } from "./auth-router";
import { memberRouter, adminRouter } from "./member-router";

// 避免未绑定账号的旧 projects 与未计费的 story 接口绕过作品空间。
export const appRouter = createRouter({
  ping: publicQuery.query(() => ({ ok: true, ts: Date.now() })),
  auth: authRouter,
  member: memberRouter,
  admin: adminRouter,
});

export type AppRouter = typeof appRouter;
