import type { Metadata, Viewport } from "next";

import { t } from "../i18n";
import { requestLocale } from "../staff/request-profile";

import "./styles/tokens.css";
import "./styles/c2.css";
import "./styles/components.css";
import "./styles/e2e.css";
import "./styles/app.css";
import "./styles/proposal.css";
import "./styles/plan-b.css";

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#FAFAF9" };

// The initial document language depends on the signed-in staff member.
export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const locale = await requestLocale();
  return {
    title: t(locale, "appTitle"),
    description: t(locale, "appDescription"),
  };
}

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const locale = await requestLocale();
  return (
    // The app translates itself. Ask the browser not to translate those strings again.
    <html lang={locale} translate="no">
      <body className="page e2e-page"><div className="app-shell">{children}</div></body>
    </html>
  );
}
