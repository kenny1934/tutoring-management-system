"use client";

import { useState } from "react";
import useSWR from "swr";
import { ChartColumn, RefreshCw } from "lucide-react";
import { AdminPageGuard } from "@/components/auth/AdminPageGuard";
import { Button, PageHeader, Segmented } from "@/components/controls";
import { PageSurface } from "@/components/layout/PageSurface";
import { useAuth } from "@/contexts/AuthContext";
import { fetchAPI } from "@/lib/api";
import { PageTransition } from "@/lib/design-system";
import { usePageTitle } from "@/lib/hooks";
import { SearchReport, type SearchUsage } from "./SearchReport";

const periods = ["7", "30", "90"].map(value => ({ value, label: value + " days" }));

function Statistics() {
  usePageTitle("Search usage");
  const { user, effectiveRole } = useAuth();
  const [days, setDays] = useState("7");
  const { data, error, isValidating, mutate } = useSWR(
    ["search-usage", days, user?.id, effectiveRole],
    () => fetchAPI<SearchUsage>(`/events/search-usage?days=${days}`),
    { keepPreviousData: false, shouldRetryOnError: false },
  );
  return (
    <PageSurface>
      <PageTransition className="mx-auto min-h-full max-w-7xl p-4 sm:p-6 xl:p-8">
        <PageHeader icon={ChartColumn} title="Search usage" subtitle="Statistics"
          actions={<>
            <Segmented label="Reporting period" options={periods} value={days} onChange={setDays} />
            <Button size="sm" icon={RefreshCw} loading={isValidating} onClick={() => void mutate()}>Refresh</Button>
          </>}
        />
        {error ? (
          <p className="py-8 text-sm" role="alert">Search usage could not load. Select Refresh to try again.</p>
        ) : data ? <SearchReport data={data} /> : (
          <p className="py-8 text-sm text-ink-subtle" role="status">Loading search usage…</p>
        )}
      </PageTransition>
    </PageSurface>
  );
}

export default function StatisticsPage() {
  return <AdminPageGuard><Statistics /></AdminPageGuard>;
}
