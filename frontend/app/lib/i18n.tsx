"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export type Language = "en" | "mn";

const LANGUAGE_STORAGE_KEY = "articlex.language";

const translations = {
  en: {
    about: "About",
    account: "Account",
    activity: "Activity",
    addTopic: "Add a topic...",
    applyPartnerProgram: "Apply to the Partner Program",
    articleXComingSoon: "ArticleX app is coming soon",
    articleXComingSoonBody:
      "We are preparing the mobile app experience. For now, ArticleX works best in this browser.",
    audience: "Audience",
    becomeMember: "Become an ArticleX member",
    blog: "Blog",
    careers: "Careers",
    checkingSession: "Checking your session...",
    chooseTopics: "Choose topics",
    close: "Close",
    copyLink: "Copy link",
    draft: "Draft",
    drafts: "Drafts",
    editing: "Editing",
    editProfile: "Edit profile",
    female: "Female",
    featured: "Featured",
    following: "Following",
    follow: "Follow",
    followers: "Followers",
    forYou: "For you",
    getApp: "Get app",
    getStarted: "Get started",
    gotIt: "Got it",
    help: "Help",
    highlights: "Highlights",
    home: "Home",
    humanThoughtStories: "Human\nThought & Stories",
    join: "Join",
    library: "Library",
    like: "Like",
    listen: "Listen",
    male: "Male",
    membership: "Membership",
    more: "More",
    navigation: "Navigation",
    new: "New",
    newList: "New list",
    notifications: "Notifications",
    noNotifications: "No notifications yet.",
    ourStory: "Our story",
    pauseListening: "Pause listening",
    privacy: "Privacy",
    profile: "Profile",
    profileInformation: "Profile information",
    publish: "Publish",
    published: "Published",
    publishing: "Publishing",
    recommendedTopics: "Recommended topics",
    readingHistory: "Reading history",
    respond: "Respond",
    responses: "Responses",
    responsesOnly: "Responses only",
    resumeListening: "Resume listening",
    repost: "Repost",
    rules: "Rules",
    save: "Save",
    savedLists: "Saved lists",
    saving: "Saving",
    scheduled: "Scheduled",
    search: "Search",
    securityApps: "Security and apps",
    selectFiveTopics: "Select up to five topics before publishing.",
    settings: "Settings",
    share: "Share",
    shareMenu: "Share options",
    shareOnBluesky: "Share on Bluesky",
    shareOnFacebook: "Share on Facebook",
    shareOnLinkedIn: "Share on LinkedIn",
    shareOnThreads: "Share on Threads",
    shareOnX: "Share on X",
    signIn: "Sign in",
    signOut: "Sign out",
    signedIn: "Signed in",
    startReading: "Start reading",
    status: "Status",
    stories: "Stories",
    stats: "Stats",
    submissions: "Submissions",
    terms: "Terms",
    textToSpeech: "Text to speech",
    tellYourStory: "Tell your story...",
    title: "Title",
    topicAlreadySelected: "Topic already selected.",
    trendingOnArticleX: "Trending on ArticleX",
    unlisted: "Unlisted",
    viewProfile: "View profile",
    voice: "Voice",
    whatAreYourThoughts: "What are your thoughts?",
    write: "Write",
    writtenBy: "Written by",
    writingFirstStory: "Writing and publishing your first story",
    writeValueProp: "A place to read, write, and deepen your understanding.",
    yourLibrary: "Your library",
    yourLists: "Your lists",
  },
  mn: {
    about: "Тухай",
    account: "Бүртгэл",
    activity: "Идэвх",
    addTopic: "Topic нэмэх...",
    applyPartnerProgram: "Partner Program-д хүсэлт илгээх",
    articleXComingSoon: "ArticleX app удахгүй",
    articleXComingSoonBody:
      "Бид mobile app experience-ийг бэлдэж байна. Одоогоор ArticleX энэ browser дээр хамгийн сайн ажиллана.",
    audience: "Үзэгчид",
    becomeMember: "ArticleX member болох",
    blog: "Блог",
    careers: "Ажлын байр",
    checkingSession: "Session шалгаж байна...",
    chooseTopics: "Topics сонгох",
    close: "Хаах",
    copyLink: "Линк хуулах",
    draft: "Draft",
    drafts: "Drafts",
    editing: "Засаж байна",
    editProfile: "Профайл засах",
    female: "Эмэгтэй",
    featured: "Онцлох",
    following: "Дагаж буй",
    follow: "Дагах",
    followers: "Дагагчид",
    forYou: "Танд",
    getApp: "App авах",
    getStarted: "Эхлэх",
    gotIt: "Ойлголоо",
    help: "Тусламж",
    highlights: "Тэмдэглэлүүд",
    home: "Нүүр",
    humanThoughtStories: "Хүний\nбодол & өгүүллүүд",
    join: "Бүртгүүлэх",
    library: "Library",
    like: "Таалагдлаа",
    listen: "Сонсох",
    male: "Эрэгтэй",
    membership: "Гишүүнчлэл",
    more: "Дэлгэрэнгүй",
    navigation: "Навигаци",
    new: "Шинэ",
    newList: "Шинэ жагсаалт",
    notifications: "Мэдэгдэл",
    noNotifications: "Одоогоор мэдэгдэл алга.",
    ourStory: "Бидний түүх",
    pauseListening: "Түр зогсоох",
    privacy: "Нууцлал",
    profile: "Профайл",
    profileInformation: "Профайлын мэдээлэл",
    publish: "Нийтлэх",
    published: "Нийтэлсэн",
    publishing: "Нийтлэл",
    recommendedTopics: "Санал болгох topics",
    readingHistory: "Уншсан түүх",
    respond: "Хариулах",
    responses: "Хариултууд",
    responsesOnly: "Responses only",
    resumeListening: "Үргэлжлүүлэх",
    repost: "Дахин нийтлэх",
    rules: "Дүрэм",
    save: "Хадгалах",
    savedLists: "Хадгалсан жагсаалт",
    saving: "Хадгалж байна",
    scheduled: "Товлосон",
    search: "Хайх",
    securityApps: "Аюулгүй байдал ба apps",
    selectFiveTopics: "Нийтлэхээс өмнө хамгийн ихдээ таван topic сонгоно.",
    settings: "Тохиргоо",
    share: "Хуваалцах",
    shareMenu: "Хуваалцах сонголтууд",
    shareOnBluesky: "Bluesky дээр хуваалцах",
    shareOnFacebook: "Facebook дээр хуваалцах",
    shareOnLinkedIn: "LinkedIn дээр хуваалцах",
    shareOnThreads: "Threads дээр хуваалцах",
    shareOnX: "X дээр хуваалцах",
    signIn: "Нэвтрэх",
    signOut: "Гарах",
    signedIn: "Нэвтэрсэн",
    startReading: "Уншиж эхлэх",
    status: "Статус",
    stories: "Нийтлэлүүд",
    stats: "Статистик",
    submissions: "Илгээсэн",
    terms: "Нөхцөл",
    textToSpeech: "Дуугаар унших",
    tellYourStory: "Өгүүллээ бичээрэй...",
    title: "Гарчиг",
    topicAlreadySelected: "Topic аль хэдийн сонгогдсон.",
    trendingOnArticleX: "ArticleX дээр тренд",
    unlisted: "Нууц",
    viewProfile: "Профайл харах",
    voice: "Хоолой",
    whatAreYourThoughts: "Таны бодол?",
    write: "Бичих",
    writtenBy: "Бичсэн",
    writingFirstStory: "Анхны нийтлэлээ бичиж нийтлэх",
    writeValueProp: "Уншиж, бичиж, ойлголтоо гүнзгийрүүлэх орон зай.",
    yourLibrary: "Таны library",
    yourLists: "Таны жагсаалт",
  },
} as const;

type TranslationKey = keyof typeof translations.en;

interface I18nContextValue {
  language: Language;
  setLanguage: (language: Language) => void;
  t: (key: TranslationKey) => string;
  toggleLanguage: () => void;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<Language>(() => {
    if (typeof window === "undefined") {
      return "en";
    }

    const storedLanguage = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (storedLanguage === "en" || storedLanguage === "mn") {
      return storedLanguage;
    }

    return "en";
  });

  useEffect(() => {
    document.documentElement.lang = language;
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  }, [language]);

  const setLanguage = useCallback((nextLanguage: Language) => {
    setLanguageState(nextLanguage);
  }, []);

  const toggleLanguage = useCallback(() => {
    setLanguageState((current) => (current === "en" ? "mn" : "en"));
  }, []);

  const value = useMemo<I18nContextValue>(
    () => ({
      language,
      setLanguage,
      t: (key) => translations[language][key],
      toggleLanguage,
    }),
    [language, setLanguage, toggleLanguage],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const context = useContext(I18nContext);

  if (!context) {
    throw new Error("useI18n must be used within I18nProvider");
  }

  return context;
}
