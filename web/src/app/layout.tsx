import type { Metadata } from "next";
import { Golos_Text, IBM_Plex_Mono } from "next/font/google";
import "./globals.css";

const golos = Golos_Text({ variable: "--font-golos", subsets: ["latin", "cyrillic", "cyrillic-ext"], display: "swap" });
const plex = IBM_Plex_Mono({ variable: "--font-plex", subsets: ["latin", "cyrillic", "cyrillic-ext"], weight: ["400", "500", "600"], display: "swap" });

export const metadata: Metadata = { title: "Дахин төлөвлөлт — БЗД 2, 30, 31-р хороо", description: "Гэр хорооллын дахин төлөвлөлтийн үнэлгээ, бэлтгэл, хувилбар" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="mn" data-theme="dark"><body className={`${golos.variable} ${plex.variable}`}>{children}</body></html>;
}
