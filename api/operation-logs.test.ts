import { describe, expect, it } from "vitest";
import { jobIdFromPath, requestStage } from "./operation-logs";

describe("双端日志关联", () => {
  it("只从作品接口提取合法任务编号", () => {
    const id = "9fecdc49-f6e0-4034-8bbb-f466ab040ebf";
    expect(jobIdFromPath(`/api/jobs/${id}`)).toBe(id);
    expect(jobIdFromPath(`/api/jobs/${id}/redraw`)).toBe(id);
    expect(jobIdFromPath("/api/jobs/not-a-job")).toBeUndefined();
  });

  it("还原中文工作阶段并限制长度", () => {
    const c = { req: { header: () => encodeURIComponent("最终保存") } } as unknown as Parameters<typeof requestStage>[0];
    expect(requestStage(c)).toBe("最终保存");
    const long = { req: { header: () => "x".repeat(200) } } as unknown as Parameters<typeof requestStage>[0];
    expect(requestStage(long)).toHaveLength(120);
  });
});
