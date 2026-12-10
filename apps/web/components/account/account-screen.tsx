"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { AccountDeleted } from "@/components/account/account-deleted";
import { DeleteAccountSection } from "@/components/account/delete-account-section";
import { KeepWorkspaceSection } from "@/components/account/keep-workspace-section";
import { ProvidersSection } from "@/components/account/providers-section";
import { UsageSection } from "@/components/account/usage-section";
import { PageContainer, PageHeader } from "@/components/common/page-header";
import { OfflineNotice } from "@/components/library/offline-notice";
import { getUsage } from "@/lib/api/endpoints";
import { queryKeys } from "@/lib/api/query-keys";
import type { Viewer } from "@/lib/auth/viewer";
import { useViewer } from "@/lib/auth/viewer-context";

const KEEP_WORKSPACE_ID = "keep-workspace-title";

/** Who is signed in, from the verified token claims (never from the API). */
function identity(viewer: Viewer): string {
  if (viewer.isGuest) return "You are using a guest workspace.";
  const who = [viewer.name, viewer.email].filter(Boolean).join(", ");
  return who ? `Signed in with Google as ${who}.` : "Signed in with Google.";
}

/** The account page while the account exists. Every query of the page lives below this. */
function AccountOverview({ onDeleted }: { onDeleted: () => void }) {
  const viewer = useViewer();
  const usage = useQuery({
    queryKey: queryKeys.usage,
    queryFn: ({ signal }) => getUsage({ signal }),
    // Coming back to the tab after asking elsewhere should show today's real figures.
    refetchOnWindowFocus: true,
  });

  return (
    <PageContainer>
      <PageHeader
        title="Account"
        description={
          <>
            <span className="wrap-anywhere">{identity(viewer)}</span> Your usage today, which AI
            providers may answer, and{" "}
            {viewer.isGuest ? "keeping or deleting this workspace" : "deleting your account"}.
          </>
        }
      />
      <OfflineNotice className="mt-6">
        You are offline. Your figures will update when the connection returns.
      </OfflineNotice>

      <div className="mt-10 flex flex-col gap-14">
        <UsageSection
          usage={usage.data}
          error={usage.error}
          isPending={usage.isPending}
          onRetry={() => void usage.refetch()}
          number="01"
          isGuest={viewer.isGuest}
          keepWorkspaceId={viewer.isGuest ? KEEP_WORKSPACE_ID : undefined}
        />
        <ProvidersSection usage={usage.data} number="02" />
        {viewer.isGuest && <KeepWorkspaceSection number="03" headingId={KEEP_WORKSPACE_ID} />}
        <DeleteAccountSection
          number={viewer.isGuest ? "04" : "03"}
          viewer={viewer}
          onDeleted={onDeleted}
        />
      </div>
    </PageContainer>
  );
}

/**
 * Account (IMPLEMENTATION.md 9.3, DECISIONS.md 3.7): today's usage, the answering budget and the
 * free-provider consent, linking Google for guests, and deleting the account. After a deletion is
 * accepted the overview unmounts, so nothing refetches once the browser is signed out.
 */
export function AccountScreen() {
  const [deleted, setDeleted] = useState(false);
  return deleted ? <AccountDeleted /> : <AccountOverview onDeleted={() => setDeleted(true)} />;
}
