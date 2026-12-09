import { env } from "cloudflare:workers";
import { call, tools } from "../../lib/lab.mjs";
import { callPlanner, plannerTools } from "../../lib/planner-chat.mjs";
import { callCreation, creationTools } from "../../lib/planner-create.mjs";

export async function POST(req: Request) {
  const reply = (body: unknown, status=200) => Response.json(body, { status, headers: {"Cache-Control":"no-store"} });
  if (req.headers.get("origin") && req.headers.get("origin") !== new URL(req.url).origin)
    return reply({error:"来源不匹配"},403);
  if (!req.headers.get("content-type")?.startsWith("application/json")) return reply({error:"需要 JSON"},415);
  const msg = await req.json().catch(()=>null) as Record<string, any> | null;
  if (msg?.jsonrpc !== "2.0") return reply({jsonrpc:"2.0",id:null,error:{code:-32600,message:"Invalid request"}},400);
  const ok = (result: unknown) => reply({jsonrpc:"2.0",id:msg.id,result});
  const info = {name:"life-planner-sync",version:"0.1.0"};
  if (msg.method === "server/discover") return ok({serverInfo:info,supportedVersions:["2026-07-28"],capabilities:{tools:{}}});
  if (msg.method === "initialize") return ok({serverInfo:info,protocolVersion:"2025-03-26",capabilities:{tools:{}}});
  if (msg.method === "notifications/initialized") return new Response(null,{status:202});
  if (msg.method === "tools/list") return ok({tools: [...tools, ...plannerTools, ...creationTools]});
  if (msg.method !== "tools/call") return reply({jsonrpc:"2.0",id:msg.id,error:{code:-32601,message:"Method not found"}});
  const user = req.headers.get("oai-authenticated-user-id");
  if (!user) return reply({error:"需要登录"},401);
  try {
    const name = msg.params?.name;
    const result = creationTools.some(tool => tool.name === name)
      ? await callCreation(env.DB, user, name, msg.params?.arguments)
      : plannerTools.some(tool => tool.name === name)
      ? await callPlanner(env.DB, user, name, msg.params?.arguments)
      : await call(env.DB,user,name,msg.params?.arguments);
    return ok({content:[{type:"text",text:JSON.stringify(result)}]});
  } catch (e) {
    return ok({isError:true,content:[{type:"text",text:e instanceof Error ? e.message : "请求失败"}]});
  }
}
