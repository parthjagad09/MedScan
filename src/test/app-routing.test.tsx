import { QueryClient } from "@tanstack/react-query";
import { createRouter, rootRouteId } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";

import { routeTree } from "@/routeTree.gen";

// Match routes without running loaders or rendering: loaders may need a server or
// network the test run lacks, and jsdom never loads the stylesheets React waits on.
describe("App routing", () => {
  it("matches a page for / instead of falling back to not found", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });

    const matches = router.matchRoutes("/");

    expect(matches.at(-1)?.routeId).not.toBe(rootRouteId);
  });

  it("matches /auth/callback as a standalone route separate from /auth", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });

    const authMatches = router.matchRoutes("/auth");
    const callbackMatches = router.matchRoutes("/auth/callback");

    expect(authMatches.at(-1)?.routeId).toBe("/auth");
    expect(callbackMatches.at(-1)?.routeId).toBe("/auth_/callback");
    expect(callbackMatches.some((m) => m.routeId === "/auth")).toBe(false);
  });

  it("matches /reset-password and authenticated routes under /_authenticated", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });

    expect(router.matchRoutes("/reset-password").at(-1)?.routeId).toBe("/reset-password");
    const dashboardMatches = router.matchRoutes("/dashboard");
    expect(dashboardMatches.some((m) => m.routeId === "/_authenticated")).toBe(true);
    expect(dashboardMatches.at(-1)?.routeId).toBe("/_authenticated/dashboard");
  });
});
