import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "next-themes";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { usePlayer } from "@/lib/player";
import App from "./App";
import "./index.css";

// `bun run dev` in a plain browser: fake the Tauri backend with sample data so the UI can be designed there.
if (import.meta.env.DEV && !("__TAURI_INTERNALS__" in window)) await import("./dev-mock");

// Messages stay clear of the player's bar.
function Messages() {
  const bar = usePlayer((s) => s.queue.length > 0 && !s.open);
  return <Toaster position="bottom-right" offset={{ bottom: bar ? 100 : 24 }} />;
}

// Each query spawns yt-dlp, so never refetch just because the window got focus.
const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } });

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      {/* Client-only app: next-themes' anti-flash script never runs here, so mark it inert to silence React 19. */}
      <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange scriptProps={{ type: "application/json" }}>
        <TooltipProvider delay={400}>
          <App />
        </TooltipProvider>
        <Messages />
      </ThemeProvider>
    </QueryClientProvider>
  </React.StrictMode>,
);
