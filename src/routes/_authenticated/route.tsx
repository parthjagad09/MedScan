import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { AppSidebar } from "@/components/mediscan/app-sidebar";
import { Logo } from "@/components/mediscan/logo";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { supabase } from "@/integrations/supabase/client";
import { sanitizeRedirectPath } from "@/lib/auth";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) {
      const target = sanitizeRedirectPath(location.href, "/dashboard");
      throw redirect({
        to: "/auth",
        search: target !== "/dashboard" ? { redirect: target } : {},
      });
    }
    return {
      user: {
        id: data.user.id,
        email: data.user.email ?? "",
      },
    };
  },
  component: AppLayout,
});

function AppLayout() {
  const { user } = Route.useRouteContext();
  return (
    <SidebarProvider>
      <AppSidebar email={user.email} />
      <SidebarInset className="min-w-0 bg-background">
        <header className="sticky top-0 z-10 flex h-14 items-center gap-3 border-b bg-background/90 px-4 backdrop-blur-sm md:hidden">
          <SidebarTrigger aria-label="Open menu" />
          <Logo className="text-foreground" />
        </header>
        <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <Outlet />
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}
