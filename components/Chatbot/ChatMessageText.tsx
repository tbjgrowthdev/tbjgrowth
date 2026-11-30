import Link from "next/link";
import { linkifyChatText } from "@/lib/chatbot/client-utils";
import { isKnownLocalePrefix, withLocalePrefix } from "@/lib/i18n";

// Chat text as text nodes only — never HTML. The few allowed links come from
// linkifyChatText; site paths get the visitor's locale prefix.
export default function ChatMessageText({ text, localePrefix }: { text: string; localePrefix: string | null }) {
  return (
    <>
      {linkifyChatText(text).map((part, i) => {
        if (part.type === "text") return <span key={i}>{part.value}</span>;
        if (part.href.startsWith("/")) {
          const first = part.href.split("/")[1] ?? "";
          const href = isKnownLocalePrefix(first) ? part.href : withLocalePrefix(localePrefix, part.href);
          return (
            <Link key={i} href={href} className="underline underline-offset-2 font-medium text-brand-orange break-all">
              {part.label}
            </Link>
          );
        }
        const external = part.href.startsWith("https://");
        return (
          <a key={i} href={part.href} target={external ? "_blank" : undefined} rel={external ? "noopener noreferrer" : undefined} className="underline underline-offset-2 font-medium text-brand-orange break-all">
            {part.label}
          </a>
        );
      })}
    </>
  );
}
