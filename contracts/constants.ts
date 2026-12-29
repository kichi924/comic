export const Session = {
  cookieName: "shengman_sid",
  maxAgeMs: 30 * 24 * 60 * 60 * 1000,
} as const;

export const ErrorMessages = {
  unauthenticated: "请先登录生漫账号",
  insufficientRole: "当前账号没有此权限",
} as const;

export const Paths = {
  login: "/login",
  // 仅用于把旧版登录链接带回独立登录页，不再执行第三方 OAuth。
  oauthCallback: "/api/oauth/callback",
} as const;
