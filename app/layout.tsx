import type { Metadata } from "next";
import "./globals.css";
import UpdateChecker from "@/components/UpdateChecker";
import DbStatusIndicator from "@/components/DbStatusIndicator";
import BluetoothChooserModal from "@/components/BluetoothChooserModal";

export const metadata: Metadata = {
  title: "Gpower CRM",
  description: "Gpower Frozen Foods CRM & POS System",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col bg-slate-50 text-slate-900 font-sans selection:bg-indigo-100 selection:text-indigo-900">
        <main className="flex-1">{children}</main>
        <div className="print:hidden">
          <DbStatusIndicator />
          <UpdateChecker />
          <BluetoothChooserModal />
        </div>
      </body>
    </html>
  );
}
