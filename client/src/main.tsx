import { queryClient } from "./query-client";
import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./host-styles.css";
import "./theme.css";

const rootEl = document.querySelector<HTMLElement>("[data-generated-space-root]");
if (!rootEl) {
  throw new Error("missing generated space root element");
}

// Standalone note: the original wrapped the app in the SDK's shared
// `spaceQueryClient` and relied on the SDK's side-effect stylesheet import.
// Here the QueryClient is local (./query-client) and the host styles are
// imported explicitly (./host-styles.css). The `hatch-space-root` class and
// `data-hatch-space-root` attribute are kept because host-styles.css (like
// the SDK's styles.css) selects on them for safe-area insets and viewport
// sizing.
createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <div className="hatch-space-root" data-hatch-space-root>
        <App />
      </div>
    </QueryClientProvider>
  </StrictMode>,
);
