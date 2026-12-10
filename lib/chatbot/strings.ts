import type { ChatLanguage } from "./defaults";

// Every visitor-facing chat string (widget, fallbacks, offline email) in the
// three site languages. Kept here, not in the component, so the server's
// fallback replies and the widget always say the same thing.

export type ChatStrings = {
  title: string;
  subtitle: string;
  placeholder: string;
  send: string;
  open: string;
  close: string;
  talkToTeam: string;
  typing: string;
  bookCall: string;
  callUs: string;
  whatsapp: string;
  aiLabel: string;
  teamLabel: string;
  aiNote: string;
  humanFormTitle: string;
  humanFormIntro: string;
  emailLabel: string;
  nameLabel: string;
  optional: string;
  submit: string;
  cancel: string;
  privacyNote: string;
  privacyLink: string;
  humanNotified: string;
  humanOffline: string;
  agentJoined: string; // "{name}" is replaced
  leadFormTitle: string;
  phoneLabel: string;
  noteLabel: string;
  leadThanks: string;
  invalidEmail: string;
  sendFailed: string;
  errorReply: string;
  limitReply: string;
  disabledReply: string;
  tooLongReply: string;
  handbackNote: string;
  emailSubject: string;
  emailIntro: string;
  emailContinue: string;
  emailFooter: string;
  online: string;
  suggestions: string[];
  helpful: string;
  notHelpful: string;
};

export const CHAT_STRINGS: Record<ChatLanguage, ChatStrings> = {
  en: {
    title: "TBJ Assistant",
    subtitle: "Replies instantly",
    placeholder: "Type your message…",
    send: "Send",
    open: "Open chat",
    close: "Close chat",
    talkToTeam: "Talk to our team",
    typing: "Typing…",
    bookCall: "Book a call",
    callUs: "Call us",
    whatsapp: "WhatsApp",
    aiLabel: "TBJ Assistant (AI)",
    teamLabel: "TBJ team",
    aiNote: "AI assistant — answers can be imperfect.",
    humanFormTitle: "Talk to our team",
    humanFormIntro: "Leave your email so we can reply even if you leave this page.",
    emailLabel: "Email",
    nameLabel: "Name",
    optional: "optional",
    submit: "Send",
    cancel: "Cancel",
    privacyNote: "We use your email only to reply to this conversation.",
    privacyLink: "Privacy policy",
    humanNotified: "Our team has been notified. You'll get a reply here — or by email if you leave.",
    humanOffline: "We're offline right now. We'll reply to your email on the next working day.",
    agentJoined: "{name} from TBJ has joined the chat.",
    leadFormTitle: "Get in touch",
    phoneLabel: "Phone",
    noteLabel: "What do you need help with?",
    leadThanks: "Thanks! Our team will contact you soon.",
    invalidEmail: "Please enter a valid email.",
    sendFailed: "Couldn't send. Please try again.",
    errorReply: "Sorry, I can't answer right now. You can call or WhatsApp us, or tap \"Talk to our team\".",
    limitReply: "We've reached our chat limit for now. Please call or WhatsApp us, or tap \"Talk to our team\".",
    disabledReply: "Chat is unavailable right now. Please call or WhatsApp us.",
    tooLongReply: "That message is too long. Please keep it under 1000 characters.",
    handbackNote: "The AI assistant is back. Our team can still see this chat.",
    emailSubject: "Reply from TBJ Growth Tech",
    emailIntro: "You have a new reply to your chat on our website:",
    emailContinue: "Continue the chat",
    emailFooter: "You're getting this because you asked to talk to our team in the website chat.",
    online: "Online",
    suggestions: ["What services do you offer?", "How much does it cost?", "Can I see your results?"],
    helpful: "Helpful",
    notHelpful: "Not helpful",
  },
  bn: {
    title: "TBJ সহকারী",
    subtitle: "সাথে সাথে উত্তর দেয়",
    placeholder: "আপনার বার্তা লিখুন…",
    send: "পাঠান",
    open: "চ্যাট খুলুন",
    close: "চ্যাট বন্ধ করুন",
    talkToTeam: "টিমের সাথে কথা বলুন",
    typing: "লিখছে…",
    bookCall: "কল বুক করুন",
    callUs: "কল করুন",
    whatsapp: "WhatsApp",
    aiLabel: "TBJ সহকারী (AI)",
    teamLabel: "TBJ টিম",
    aiNote: "AI সহকারী — উত্তরে ভুল থাকতে পারে।",
    humanFormTitle: "টিমের সাথে কথা বলুন",
    humanFormIntro: "আপনার email দিন, যাতে আপনি পেজ ছেড়ে গেলেও আমরা উত্তর পাঠাতে পারি।",
    emailLabel: "Email",
    nameLabel: "নাম",
    optional: "ঐচ্ছিক",
    submit: "পাঠান",
    cancel: "বাতিল",
    privacyNote: "আপনার email শুধু এই কথোপকথনের উত্তর দিতে ব্যবহার হবে।",
    privacyLink: "প্রাইভেসি পলিসি",
    humanNotified: "আমাদের টিমকে জানানো হয়েছে। এখানেই উত্তর পাবেন — চলে গেলে email-এ।",
    humanOffline: "আমরা এখন অফলাইন। পরের কর্মদিবসে আপনার email-এ উত্তর দেব।",
    agentJoined: "TBJ থেকে {name} চ্যাটে যোগ দিয়েছেন।",
    leadFormTitle: "যোগাযোগ করুন",
    phoneLabel: "ফোন",
    noteLabel: "কোন বিষয়ে সাহায্য দরকার?",
    leadThanks: "ধন্যবাদ! আমাদের টিম শীঘ্রই যোগাযোগ করবে।",
    invalidEmail: "সঠিক email দিন।",
    sendFailed: "পাঠানো যায়নি। আবার চেষ্টা করুন।",
    errorReply: "দুঃখিত, এই মুহূর্তে উত্তর দিতে পারছি না। কল বা WhatsApp করুন, অথবা \"টিমের সাথে কথা বলুন\" চাপুন।",
    limitReply: "এই মুহূর্তে চ্যাটের সীমা পূর্ণ হয়েছে। কল বা WhatsApp করুন, অথবা \"টিমের সাথে কথা বলুন\" চাপুন।",
    disabledReply: "চ্যাট এখন বন্ধ আছে। কল বা WhatsApp করুন।",
    tooLongReply: "বার্তাটি বেশি লম্বা। ১০০০ অক্ষরের মধ্যে লিখুন।",
    handbackNote: "AI সহকারী আবার ফিরে এসেছে। আমাদের টিম এখনো এই চ্যাট দেখতে পাচ্ছে।",
    emailSubject: "TBJ Growth Tech থেকে উত্তর",
    emailIntro: "আমাদের ওয়েবসাইটের চ্যাটে আপনার জন্য নতুন উত্তর এসেছে:",
    emailContinue: "চ্যাট চালিয়ে যান",
    emailFooter: "ওয়েবসাইটের চ্যাটে টিমের সাথে কথা বলতে চেয়েছিলেন বলে এই email পাচ্ছেন।",
    online: "অনলাইন",
    suggestions: ["আপনারা কী কী সার্ভিস দেন?", "খরচ কেমন পড়বে?", "আপনাদের কাজের ফলাফল দেখাবেন?"],
    helpful: "উপকারী",
    notHelpful: "উপকারী নয়",
  },
  ar: {
    title: "مساعد TBJ",
    subtitle: "يرد فورًا",
    placeholder: "اكتب رسالتك…",
    send: "إرسال",
    open: "افتح المحادثة",
    close: "أغلق المحادثة",
    talkToTeam: "تحدث مع فريقنا",
    typing: "يكتب…",
    bookCall: "احجز مكالمة",
    callUs: "اتصل بنا",
    whatsapp: "واتساب",
    aiLabel: "مساعد TBJ (ذكاء اصطناعي)",
    teamLabel: "فريق TBJ",
    aiNote: "مساعد ذكاء اصطناعي — قد تكون الإجابات غير دقيقة.",
    humanFormTitle: "تحدث مع فريقنا",
    humanFormIntro: "اترك بريدك الإلكتروني لنرد عليك حتى لو غادرت الصفحة.",
    emailLabel: "البريد الإلكتروني",
    nameLabel: "الاسم",
    optional: "اختياري",
    submit: "إرسال",
    cancel: "إلغاء",
    privacyNote: "نستخدم بريدك فقط للرد على هذه المحادثة.",
    privacyLink: "سياسة الخصوصية",
    humanNotified: "تم إبلاغ فريقنا. ستصلك الإجابة هنا — أو عبر البريد إذا غادرت.",
    humanOffline: "نحن غير متصلين الآن. سنرد على بريدك في يوم العمل التالي.",
    agentJoined: "انضم {name} من TBJ إلى المحادثة.",
    leadFormTitle: "تواصل معنا",
    phoneLabel: "الهاتف",
    noteLabel: "بماذا يمكننا مساعدتك؟",
    leadThanks: "شكرًا! سيتواصل فريقنا معك قريبًا.",
    invalidEmail: "يرجى إدخال بريد إلكتروني صحيح.",
    sendFailed: "تعذر الإرسال. حاول مرة أخرى.",
    errorReply: "عذرًا، لا أستطيع الرد الآن. اتصل بنا أو راسلنا على واتساب، أو اضغط \"تحدث مع فريقنا\".",
    limitReply: "وصلنا إلى حد المحادثات حاليًا. اتصل بنا أو راسلنا على واتساب، أو اضغط \"تحدث مع فريقنا\".",
    disabledReply: "المحادثة غير متاحة الآن. اتصل بنا أو راسلنا على واتساب.",
    tooLongReply: "الرسالة طويلة جدًا. يرجى ألا تتجاوز 1000 حرف.",
    handbackNote: "عاد المساعد الذكي. لا يزال فريقنا يرى هذه المحادثة.",
    emailSubject: "رد من TBJ Growth Tech",
    emailIntro: "لديك رد جديد على محادثتك في موقعنا:",
    emailContinue: "تابع المحادثة",
    emailFooter: "تصلك هذه الرسالة لأنك طلبت التحدث مع فريقنا في محادثة الموقع.",
    online: "متصل",
    suggestions: ["ما الخدمات التي تقدمونها؟", "كم التكلفة؟", "هل يمكنني رؤية نتائجكم؟"],
    helpful: "مفيد",
    notHelpful: "غير مفيد",
  },
};

export function chatStrings(language: string | null | undefined): ChatStrings {
  return CHAT_STRINGS[language === "bn" || language === "ar" ? language : "en"];
}
