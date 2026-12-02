import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// Fills the Content-Security-Policy in index.html with this build's Supabase address.
function contentSecurityPolicy(supabaseUrl: string): Plugin {
  let origin = "";
  let host = "";
  try {
    const u = new URL(supabaseUrl);
    origin = u.origin;
    host = u.host;
  } catch {
    /* no Supabase configured: the portal shows a notice and makes no requests */
  }
  return {
    name: "dh-csp",
    transformIndexHtml(html) {
      return html
        .replaceAll("%SUPABASE_ORIGIN%", origin)
        .replaceAll("%SUPABASE_WS%", host ? `wss://${host}` : "")
        // Keep plain-http test servers working; real builds always use https.
        .replaceAll("%UPGRADE%", origin.startsWith("https:") ? "; upgrade-insecure-requests" : "");
    },
  };
}

// BASE_PATH lets the same build run from a sub-path, e.g. GitHub Pages serves this repo
// at /DH-Property-Management/. Defaults to the domain root.
export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), "VITE_"), ...process.env };
  return {
    base: process.env.BASE_PATH ?? "/",
    plugins: [react(), contentSecurityPolicy(env.VITE_SUPABASE_URL ?? "")],
  };
});
