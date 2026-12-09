import { env } from "cloudflare:workers";
import { call } from "../../../lib/lab.mjs";

export const dynamic = "force-dynamic";

function json(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function execute(req: Request, action: string, args = {}) {
  const owner = req.headers.get("oai-authenticated-user-id");
  if (!owner) return json({ error: "站点登录已过期。" }, 401);
  try {
    return json(await call(env.DB, owner, action, args));
  } catch (e) {
    if (e instanceof Error && /^[\u3400-\u9fff]/u.test(e.message)) {
      return json({ error: e.message }, 409);
    }
    console.error("Task storage failed", action);
    return json({ error: "暂时无法访问任务数据库。" }, 500);
  }
}

export function GET(req: Request) {
  return execute(req, "list_tasks");
}

export async function POST(req: Request) {
  if (req.headers.get("origin") !== new URL(req.url).origin)
    return json({ error: "请求来源与站点不一致。" }, 403);
  if (req.headers.get("content-type")?.split(";")[0] !== "application/json")
    return json({ error: "需要 JSON 请求。" }, 415);
  const body = await req.json().catch(() => null) as { action?: string; args?: Record<string, unknown> } | null;
  if (!body || typeof body.action !== "string" ||
      !["preview_batch", "confirm_batch", "cancel_batch"].includes(body.action)
      || !body.args || typeof body.args !== "object" || Array.isArray(body.args))
    return json({ error: "无效的任务操作。" }, 400);
  return execute(req, body.action, body.args);
}
