import { DEFAULT_SITE_SKIN, SITE_SKINS } from "../contracts/site-skins";
import {
  mysqlTable,
  serial,
  varchar,
  text,
  longtext,
  timestamp,
  decimal,
  int,
  bigint,
  uniqueIndex,
  mysqlEnum,
  date,
  index,
} from "drizzle-orm/mysql-core";

export const wallets = mysqlTable("comic_wallets", {
  id: serial("id").primaryKey(),
  visitorKey: varchar("visitor_key", { length: 80 }).notNull().unique(),
  balance: int("balance").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow().onUpdateNow(),
});

export const creditEntries = mysqlTable("comic_credit_entries", {
  id: serial("id").primaryKey(),
  walletId: bigint("wallet_id", { mode: "number", unsigned: true }).notNull(),
  taskId: varchar("task_id", { length: 100 }).notNull(),
  kind: varchar("kind", { length: 24 }).notNull(),
  amount: int("amount").notNull(),
  note: varchar("note", { length: 160 }).notNull(),
  inputTokens: int("input_tokens").notNull().default(0),
  outputTokens: int("output_tokens").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, table => [uniqueIndex("credit_task_kind").on(table.taskId, table.kind), index("wallet_ledger").on(table.walletId, table.id)]);

// 每个业务任务只有一条净额账户；creditEntries 保存不可变差额事件，退款后授权重试可再次结算。
export const creditSettlements = mysqlTable("comic_credit_settlements", {
  taskId: varchar("task_id", { length: 100 }).primaryKey(),
  walletId: bigint("wallet_id", { mode: "number", unsigned: true }).notNull(),
  jobId: varchar("job_id", { length: 36 }),
  operation: varchar("operation", { length: 16 }),
  settled: int("settled").notNull().default(0),
  revision: int("revision").notNull().default(0),
  updatedAt: timestamp("updated_at").notNull().defaultNow().onUpdateNow(),
});

export const jobWork = mysqlTable("comic_job_work", {
  taskId: varchar("task_id", { length: 100 }).primaryKey(),
  jobId: varchar("job_id", { length: 36 }).notNull(),
  kind: varchar("kind", { length: 24 }).notNull(),
  leaseId: varchar("lease_id", { length: 36 }).notNull(),
  leaseExpiresAt: timestamp("lease_expires_at", { fsp: 3 }).notNull(),
  heartbeatAt: timestamp("heartbeat_at", { fsp: 3 }).notNull().defaultNow(),
  revision: int("revision").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow().onUpdateNow(),
}, table => [index("job_work_lease").on(table.leaseExpiresAt), index("job_work_job").on(table.jobId)]);

export const projects = mysqlTable("comic_projects", {
  id: serial("id").primaryKey(),
  title: varchar("title", { length: 80 }).notNull(),
  style: varchar("style", { length: 32 }).notNull(),
  duration: decimal("duration", { precision: 6, scale: 2 }).notNull(),
  synopsis: text("synopsis"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const comicJobs = mysqlTable("comic_jobs", {
  id: varchar("id", { length: 36 }).primaryKey(),
  ownerKey: varchar("owner_key", { length: 100 }).notNull(),
  title: varchar("title", { length: 80 }).notNull().default("未命名故事"),
  status: varchar("status", { length: 20 }).notNull().default("processing"),
  progress: int("progress").notNull().default(0),
  stage: varchar("stage", { length: 120 }).notNull().default("等待画面理解"),
  payload: longtext("payload").notNull(),
  result: longtext("result"),
  error: text("error"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow().onUpdateNow(),
});

export const comicShares = mysqlTable("comic_shares", {
  id: serial("id").primaryKey(),
  token: varchar("token", { length: 32 }).notNull().unique(),
  ownerKey: varchar("owner_key", { length: 100 }).notNull(),
  title: varchar("title", { length: 80 }).notNull(),
  snapshot: longtext("snapshot").notNull(),
  views: int("views").notNull().default(0),
  invites: int("invites").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// 可跨服务重启追查的轻量运行日志；不保存作品、转写、图片、Cookie 或请求正文。
// log_date 用于按日查询和定期清理，client_request_id 用于锚定浏览器报告。
export const operationLogs = mysqlTable("comic_operation_logs", {
  id: varchar("id", { length: 36 }).primaryKey(),
  logDate: date("log_date").notNull(),
  source: varchar("source", { length: 16 }).notNull(),
  kind: varchar("kind", { length: 40 }).notNull(),
  level: varchar("level", { length: 12 }).notNull().default("info"),
  requestId: varchar("request_id", { length: 36 }),
  clientRequestId: varchar("client_request_id", { length: 36 }),
  jobId: varchar("job_id", { length: 36 }),
  stage: varchar("stage", { length: 120 }),
  method: varchar("method", { length: 12 }),
  path: varchar("path", { length: 240 }),
  status: int("status"),
  durationMs: int("duration_ms"),
  message: varchar("message", { length: 1200 }),
  detail: text("detail"),
  createdAt: timestamp("created_at", { fsp: 3 }).notNull().defaultNow(),
}, table => [
  index("operation_log_date").on(table.logDate),
  index("operation_client_request").on(table.clientRequestId, table.createdAt),
  index("operation_request").on(table.requestId, table.createdAt),
  index("operation_job_date").on(table.jobId, table.logDate),
]);

export const users = mysqlTable("users", {
  id: serial("id").primaryKey(),
  unionId: varchar("unionId", { length: 255 }).notNull().unique(),
  ownerKey: varchar("owner_key", { length: 36 }).unique(),
  bio: varchar("bio", { length: 120 }),
  plusUntil: timestamp("plus_until"),
  suspendedAt: timestamp("suspended_at"),
  sessionVersion: int("session_version").notNull().default(0),
  passwordHash: varchar("password_hash", { length: 255 }),
  name: varchar("name", { length: 255 }),
  email: varchar("email", { length: 320 }),
  avatar: text("avatar"),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt")
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
  lastSignInAt: timestamp("lastSignInAt").defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

export const adminEvents = mysqlTable("comic_admin_events", {
  id: serial("id").primaryKey(),
  requestId: varchar("request_id", { length: 36 }).notNull().unique(),
  actorId: bigint("actor_id", { mode: "number", unsigned: true }).notNull(),
  targetId: bigint("target_id", { mode: "number", unsigned: true }),
  action: varchar("action", { length: 32 }).notNull(),
  reason: varchar("reason", { length: 120 }).notNull(),
  amount: int("amount"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// 只保存商户号，签名材料留给未来由密钥服务注入。记录渠道草稿不能启用支付。
export const paymentDrafts = mysqlTable("comic_payment_drafts", {
  channel: varchar("channel", { length: 16 }).primaryKey(),
  merchantId: varchar("merchant_id", { length: 32 }).notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow().onUpdateNow(),
});

export const shareLikes = mysqlTable("comic_share_likes", {
  token: varchar("token", { length: 32 }).notNull().references(() => comicShares.token, { onDelete: "cascade" }),
  ownerKey: varchar("owner_key", { length: 100 }).notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, table => [uniqueIndex("one_like_per_reader").on(table.token, table.ownerKey)]);

// Singleton for the public website. Only a known skin ID may be published.
export const siteAppearance = mysqlTable("comic_site_appearance", {
  scope: mysqlEnum("scope", ["website"]).primaryKey(),
  skin: mysqlEnum("skin", SITE_SKINS).notNull().default(DEFAULT_SITE_SKIN),
  updatedAt: timestamp("updated_at").notNull().defaultNow().onUpdateNow(),
});
