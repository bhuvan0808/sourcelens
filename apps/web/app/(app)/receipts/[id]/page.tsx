import type { Metadata } from "next";

import { ReceiptScreen } from "@/components/receipts/receipt-screen";

export const metadata: Metadata = { title: "Deletion receipt" };

/**
 * One deletion receipt. The id is checked by the API, which answers 404 for anything the caller
 * does not own; the screen says so without revealing whether the receipt exists.
 */
export default async function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ReceiptScreen key={id} id={id} />;
}
