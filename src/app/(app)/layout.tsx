import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { Sidebar } from "@/components/layout/sidebar";
import { Header } from "@/components/layout/header";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getServerSession(authOptions);

  if (!session || !session.user.isActive) {
    redirect("/login");
  }

  return (
    <div className="h-screen bg-background overflow-hidden">
      <a
        href="#konten"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:m-0 focus:h-auto focus:w-auto focus:overflow-visible focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:whitespace-normal focus:text-primary-foreground focus:outline-none focus:ring-2 focus:ring-foreground focus:ring-offset-2 focus:ring-offset-background md:focus:left-[234px]"
      >
        Lewati ke konten
      </a>
      <Sidebar />
      <div className="md:ml-[218px] flex flex-col h-screen">
        <Header />
        <main id="konten" tabIndex={-1} className="flex-1 min-h-0 p-4 md:p-6 overflow-auto pb-safe focus:outline-none">{children}</main>
      </div>
    </div>
  );
}
