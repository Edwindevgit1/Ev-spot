import { notFound } from "next/navigation";
import { BrowserApp } from "./BrowserApp";

// Rendered for each request. Every address gives the same small page, so storing one per address would only fill the disk.
export const dynamic = "force-dynamic";

/** Every page of the app. Which one it is, React Router decides in the browser (routes/AppRoutes.tsx). */
export default async function Page({ params }: { params: Promise<{ slug?: string[] }> }) {
  // The API is the gateway's. A call that gets here instead must fail as one, not be answered with a web page.
  if ((await params).slug?.[0] === "api") notFound();
  return <BrowserApp />;
}
