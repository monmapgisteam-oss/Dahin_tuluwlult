import type { Metadata } from "next";
import "./fonts.css";
import "./globals.css";

export const metadata: Metadata = { title: "Дахин төлөвлөлт — БЗД 2, 30, 31-р хороо", description: "Гэр хорооллын дахин төлөвлөлтийн үнэлгээ, бэлтгэл, хувилбар" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="mn" data-theme="dark"><body>{children}</body></html>;
}
