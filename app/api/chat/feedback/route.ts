import { z } from "zod";
import { withinIpAndGlobalLimits } from "@/lib/rate-limit";
import { setFeedback } from "@/lib/chatbot/visitor-api";
import { idSchema, json, readJsonBody, tokenSchema } from "@/lib/chatbot/http";

// 👍/👎 on an AI reply in the website chat (lib/chatbot/visitor-api.ts setFeedback).

const schema = z.object({
  conversationId: idSchema,
  visitorToken: tokenSchema,
  messageId: idSchema,
  value: z.enum(["UP", "DOWN"]).nullable(),
});

export async function POST(req: Request) {
  const read = await readJsonBody(req);
  if ("error" in read) return read.error;
  const parsed = schema.safeParse(read.body);
  if (!parsed.success) return json({ status: "invalid" }, 400);

  if (!(await withinIpAndGlobalLimits(req, "CHAT_IP_LIMITER", "CHAT_GLOBAL_LIMITER"))) return json({ status: "limit" }, 429);

  try {
    const result = await setFeedback(parsed.data);
    return json(result, result.status === "ok" ? 200 : 404);
  } catch (error) {
    console.error("Chat feedback failed:", error);
    return json({ status: "error" }, 500);
  }
}
