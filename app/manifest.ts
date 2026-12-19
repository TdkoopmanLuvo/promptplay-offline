import type { MetadataRoute } from "next";

/**
 * PromptPlay as an app on the phone (6 Dec 2026): "Zet op beginscherm" in Safari or "App installeren" in Chrome
 * opens PromptPlay full screen with its own icon. No app store, no cost; it is the same website.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "PromptPlay",
    short_name: "PromptPlay",
    description: "Maak van je nummer, foto of dans een game die je fans spelen. Niet luisteren. Spelen.",
    lang: "nl",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0e0c1c",
    theme_color: "#0e0c1c",
    categories: ["music", "games", "entertainment"],
    icons: [
      { src: "/icon1.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon2.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon2.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Games", url: "/games" },
      { name: "De Speellijst", url: "/speellijst" },
    ],
  };
}
