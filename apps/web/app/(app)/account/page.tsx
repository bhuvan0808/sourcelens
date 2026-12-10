import type { Metadata } from "next";

import { AccountScreen } from "@/components/account/account-screen";

export const metadata: Metadata = { title: "Account" };

/** Usage, free-provider consent, keeping a guest workspace and deleting the account. */
export default function AccountPage() {
  return <AccountScreen />;
}
