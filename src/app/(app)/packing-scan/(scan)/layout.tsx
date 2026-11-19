import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Packing",
};

export default function PackingScanLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
