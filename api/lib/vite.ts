import type { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import fs from "fs";
import path from "path";

type App = Hono<{ Bindings: HttpBindings }>;

export function serveStaticFiles(app: App) {
  const distPath = path.resolve(import.meta.dirname, "../dist/public");

  // New and earlier downloaded readers load these public OFL fonts from file: URLs.
  // Other assets and API responses retain their existing origin restrictions.
  for (const family of ["ma-shan-zheng", "zcool-kuaile"]) {
    app.use(`/fonts/${family}/regular.woff2`, async (c, next) => {
      await next();
      if (c.res.ok) c.res.headers.set("Access-Control-Allow-Origin", "*");
    });
  }

  app.use("*", serveStatic({ root: "./dist/public" }));

  app.notFound((c) => {
    const accept = c.req.header("accept") ?? "";
    if (!accept.includes("text/html")) {
      return c.json({ error: "Not Found" }, 404);
    }
    const indexPath = path.resolve(distPath, "index.html");
    const content = fs.readFileSync(indexPath, "utf-8");
    return c.html(content);
  });
}
