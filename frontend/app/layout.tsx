import type { Metadata } from "next";
import { AuthProvider } from "@/app/components/auth-provider";
import { AppShell } from "@/app/components/app-shell";
import { GoogleOAuthWrapper } from "@/app/components/google-oauth-wrapper";
import { I18nProvider } from "@/app/lib/i18n";
import "./globals.css";

export const metadata: Metadata = {
  title: "ArticleX",
  icons: {
    icon: "/X.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full bg-app text-app-text">
        <GoogleOAuthWrapper>
          <I18nProvider>
            <AuthProvider>
              <AppShell>{children}</AppShell>
            </AuthProvider>
          </I18nProvider>
        </GoogleOAuthWrapper>
      </body>
    </html>
  );
}
