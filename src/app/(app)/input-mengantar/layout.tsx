import { InputMengantarTabs } from "@/components/layout/section-tabs";

export default function InputMengantarSectionLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-4">
      <InputMengantarTabs />
      {children}
    </div>
  );
}
