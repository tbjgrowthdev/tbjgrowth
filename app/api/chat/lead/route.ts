import { z } from "zod";
import { withinIpAndGlobalLimits } from "@/lib/rate-limit";
import { submitChatLead } from "@/lib/chatbot/visitor-api";
import { idSchema, json, readJsonBody, requestVisitorKey, tokenSchema } from "@/lib/chatbot/http";

// The in-chat lead form (shown when the AI spots buying intent). Creates a
// lead with source "AI Chat" and the transcript (lib/chatbot/visitor-api.ts).

const schema = z.object({
  conversationId: idSchema,
  visitorToken: tokenSchema,
  name: z.string().trim().min(1).max(200),
  email: z.string().trim().toLowerCase().email().max(320),
  phone: z.string().trim().max(50).nullish(),
  note: z.string().trim().max(2000).nullish(),
});

export async function POST(req: Request) {
  const read = await readJsonBody(req);
  if ("error" in read) return read.error;
  const parsed = schema.safeParse(read.body);
  if (!parsed.success) return json({ status: "invalid" }, 400);

  if (!(await withinIpAndGlobalLimits(req, "CHAT_IP_LIMITER", "CHAT_GLOBAL_LIMITER"))) return json({ status: "limit" }, 429);

  try {
    const d = parsed.data;
    const result = await submitChatLead({ conversationId: d.conversationId, visitorToken: d.visitorToken, name: d.name, email: d.email, phone: d.phone ?? null, note: d.note ?? null, visitorKey: await requestVisitorKey(req) });
    const status = result.status === "ok" ? 200 : result.status === "not_found" ? 404 : result.status === "disabled" ? 503 : result.status === "limit" ? 429 : 400;
    return json(result, status);
  } catch (error) {
    console.error("Chat lead failed:", error);
    return json({ status: "error" }, 500);
  }
}
