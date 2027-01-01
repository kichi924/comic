import type { FetchCreateContextFnOptions } from "@trpc/server/adapters/fetch";
import type { User } from "@db/schema";
import { authenticateRequest } from "./local-auth";

export type TrpcContext = {
  req: Request;
  resHeaders: Headers;
  user?: User;
};

export async function createContext(
  opts: FetchCreateContextFnOptions,
): Promise<TrpcContext> {
  const ctx: TrpcContext = { req: opts.req, resHeaders: opts.resHeaders };
  ctx.resHeaders.set("Cache-Control", "private, no-store");
  try {
    ctx.user = await authenticateRequest(opts.req.headers);
  } catch (error) {
    // 只有缺失、过期或已撤销的会话才是游客。查库暂时失败时不能用 null 覆盖有效账号。
    if (!(error instanceof Error) || error.message !== "AUTH_REQUIRED") throw error;
  }
  return ctx;
}
