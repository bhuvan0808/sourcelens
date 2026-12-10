import type { Metadata } from "next";

import { ReceiptsScreen } from "@/components/receipts/receipts-screen";

export const metadata: Metadata = { title: "Receipts" };

/** Every deletion receipt in the account. Data loads in the browser through the API. */
export default function ReceiptsPage() {
  return <ReceiptsScreen />;
}
