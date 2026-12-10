import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import PageTitle from "@/components/Admin/PageTitle";
import ChatConversationLive from "@/components/Admin/Chatbot/ChatConversationLive";
import { getChatConversation } from "../../../actions/chatbot";
import { requireSession } from "@/lib/auth-guard";

export default async function ChatConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [data, session] = await Promise.all([getChatConversation(id), requireSession()]);
  if (!data) notFound();

  return (
    <div className="space-y-4 max-w-4xl">
      <Link href="/admin/chatbot" className="inline-flex items-center gap-1 text-sm text-caption hover:text-foreground">
        <ArrowLeft size={14} /> Chat inbox
      </Link>
      <PageTitle>Chat Conversation</PageTitle>
      <ChatConversationLive initial={data} myId={session.user.id} />
    </div>
  );
}
