import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import PageTitle from "@/components/Admin/PageTitle";
import ChatbotSettingsForm from "@/components/Admin/Chatbot/ChatbotSettingsForm";
import { getChatbotSettingsForAdmin } from "../../../actions/chatbot";
import { TEXT_PROVIDERS, PROVIDER_LABEL } from "@/lib/content-pipeline/providers/catalog";

export default async function ChatbotSettingsPage() {
  const settings = await getChatbotSettingsForAdmin();
  const providers = TEXT_PROVIDERS.map((p) => ({ value: p, label: PROVIDER_LABEL[p] ?? p }));
  const timezones = Intl.supportedValuesOf("timeZone");

  return (
    <div className="space-y-6 max-w-3xl">
      <Link href="/admin/chatbot" className="inline-flex items-center gap-1 text-sm text-caption hover:text-foreground">
        <ArrowLeft size={14} /> Chat inbox
      </Link>
      <PageTitle>Chatbot Settings</PageTitle>
      <ChatbotSettingsForm initial={settings} providers={providers} timezones={timezones} />
    </div>
  );
}
