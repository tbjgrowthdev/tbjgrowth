import { z } from "zod";
import { withinIpAndGlobalLimits, withinRateLimit } from "@/lib/rate-limit";
import { handleChatTurn } from "@/lib/chatbot/respond";
import { pollConversation } from "@/lib/chatbot/visitor-api";
import { chatStrings } from "@/lib/chatbot/strings";
import { getLocaleByCode } from "@/lib/i18n";
import { idSchema, json, localeSchema, pagePathSchema, readJsonBody, requestVisitorKey, tokenSchema } from "@/lib/chatbot/http";

// Public website chat (components/Chatbot). Unauthenticated by design: a
// conversation is addressed by id + its secret visitorToken. Every send can
// cost an AI call, so it is rate-limited per IP and overall (wrangler.jsonc),
// and the AI reply count is capped per day (ChatbotSettings.dailyMessageCap).

const sendSchema = z.object({
  conversationId: idSchema.nullish(),
  visitorToken: tokenSchema.nullish(),
  // The real length rule (1000) is the handler's, so it can answer "too long" in the visitor's language.
  message: z.string().trim().min(1).max(5000),
  locale: localeSchema,
  pagePath: pagePathSchema,
});

export async function POST(req: Request) {
  const read = await readJsonBody(req);
  if ("error" in read) return read.error;
  const parsed = sendSchema.safeParse(read.body);
  if (!parsed.success) return json({ error: "bad_request" }, 400);
  const input = parsed.data;

  if (!(await withinIpAndGlobalLimits(req, "CHAT_IP_LIMITER", "CHAT_GLOBAL_LIMITER"))) {
    const strings = chatStrings(getLocaleByCode(input.locale)?.language);
    return json({ status: "limit", conversationId: input.conversationId ?? null, visitorToken: input.visitorToken ?? null, reply: strings.limitReply }, 429);
  }

  try {
    const result = await handleChatTurn({
      conversationId: input.conversationId ?? null,
      visitorToken: input.visitorToken ?? null,
      message: input.message,
      locale: input.locale,
      pagePath: input.pagePath,
      visitorKey: await requestVisitorKey(req),
    });
    return json(result, result.status === "disabled" ? 503 : 200);
  } catch (error) {
    console.error("Chat send failed:", error);
    return json({ error: "server_error" }, 500);
  }
}

const pollSchema = z.object({
  id: idSchema.nullish(),
  token: tokenSchema.nullish(),
  after: idSchema.nullish(),
  locale: localeSchema,
});

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const parsed = pollSchema.safeParse({
    id: params.get("id"),
    token: params.get("token"),
    after: params.get("after"),
    locale: params.get("locale") ?? "en-GB",
  });
  if (!parsed.success) return json({ error: "bad_request" }, 400);

  // Polling is a cheap read, so it has its own per-IP limiter and never
  // spends the send budget or the overall cap.
  if (!(await withinRateLimit("CHAT_POLL_IP_LIMITER", req.headers.get("cf-connecting-ip") ?? "unknown"))) {
    return json({ error: "limit" }, 429);
  }

  try {
    const view = await pollConversation({ id: parsed.data.id ?? null, token: parsed.data.token ?? null, after: parsed.data.after ?? null, locale: parsed.data.locale });
    if (view.status === "not_found") return json({ error: "not_found" }, 404);
    return json(view);
  } catch (error) {
    console.error("Chat poll failed:", error);
    return json({ error: "server_error" }, 500);
  }
}
