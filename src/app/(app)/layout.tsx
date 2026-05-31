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
      <Sidebar />
      <div className="md:ml-52 flex flex-col h-screen">
        <Header />
        <main className="flex-1 min-h-0 p-3 md:p-5 overflow-auto pb-safe">{children}</main>
      </div>
    </div>
  );
}
