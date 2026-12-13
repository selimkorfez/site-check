import type { Metadata } from "next";
import SiteCheck from "@/components/SiteCheck";

export const metadata: Metadata = {
  title: "Free website health check | Korfez Studio",
  description:
    "Check any website in about 10 seconds: speed, phones, Google, security, contact details, UK legal basics and accessibility, in plain English. Free, no sign-up.",
  alternates: { canonical: "/check" },
  openGraph: {
    title: "Is your website losing you customers?",
    description: "Free plain-English website health check for UK small businesses, by Korfez Studio.",
    url: "/check",
  },
};

export default function CheckPage() {
  return <SiteCheck />;
}
