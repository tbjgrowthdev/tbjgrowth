import { z } from "zod";
import { withinIpAndGlobalLimits } from "@/lib/rate-limit";
import { requestHuman } from "@/lib/chatbot/visitor-api";
import { idSchema, json, localeSchema, pagePathSchema, readJsonBody, requestVisitorKey, tokenSchema } from "@/lib/chatbot/http";

// "Talk to our team" from the website chat: stores the visitor's email on the
// conversation, creates one lead and pushes the admins (lib/chatbot/visitor-api.ts).

const schema = z.object({
  conversationId: idSchema.nullish(),
  visitorToken: tokenSchema.nullish(),
  email: z.string().trim().toLowerCase().email().max(320),
  name: z.string().trim().max(200).nullish(),
  locale: localeSchema,
  pagePath: pagePathSchema,
});

export async function POST(req: Request) {
  const read = await readJsonBody(req);
  if ("error" in read) return read.error;
  const parsed = schema.safeParse(read.body);
  if (!parsed.success) return json({ status: "invalid" }, 400);

  if (!(await withinIpAndGlobalLimits(req, "CHAT_IP_LIMITER", "CHAT_GLOBAL_LIMITER"))) return json({ status: "limit" }, 429);

  try {
    const d = parsed.data;
    const result = await requestHuman({
      conversationId: d.conversationId ?? null,
      visitorToken: d.visitorToken ?? null,
      email: d.email,
      name: d.name ?? null,
      locale: d.locale,
      pagePath: d.pagePath,
      visitorKey: await requestVisitorKey(req),
    });
    const status = result.status === "ok" ? 200 : result.status === "disabled" ? 503 : result.status === "limit" ? 429 : 400;
    return json(result, status);
  } catch (error) {
    console.error("Chat human request failed:", error);
    return json({ status: "error" }, 500);
  }
}
