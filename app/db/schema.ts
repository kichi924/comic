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
  balance: int("balance").notNull().default(100000),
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
}, table => [uniqueIndex("credit_task_kind").on(table.taskId, table.kind)]);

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
