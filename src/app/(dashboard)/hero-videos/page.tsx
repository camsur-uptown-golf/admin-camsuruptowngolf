import type { Metadata } from "next";
import HeroVideos from "@/components/HeroVideos";

export const metadata: Metadata = { title: "Hero video" };

export default function HeroVideosPage() {
  return <HeroVideos />;
}
