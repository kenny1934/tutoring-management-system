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
import { Details } from "./Detail";
import { SearchReport, type SearchUsage } from "./SearchReport";
import { TeachingReport, type TeachingUsage } from "./TeachingReport";

const sections = ["Overview", "Teaching", "School Progress", "Search"] as const;
const periods = ["7", "30", "90"].map(value => ({ value, label: value + " days" }));

function Statistics() {
  usePageTitle("Statistics");
  const [section, setSection] = useState<typeof sections[number]>("Overview");
  const [view, setView] = useState("chart");
  const endpoint = section === "Search" ? "search-usage" : "teaching-usage";
  const { user, effectiveRole } = useAuth();
  const [days, setDays] = useState("7");
  const { data, error, isValidating, mutate } = useSWR(
    [endpoint, days, user?.id, effectiveRole],
    () => fetchAPI<SearchUsage | TeachingUsage>(`/events/${endpoint}?days=${days}`),
    { keepPreviousData: false, shouldRetryOnError: false },
  );
  return (
    <PageSurface>
      <PageTransition className="mx-auto min-h-full max-w-7xl p-4 sm:p-6 xl:p-8">
        <PageHeader icon={ChartColumn} title="Statistics"
          actions={<>
            <Segmented label="Reporting period" options={periods} value={days} onChange={setDays} />
            <Button size="sm" icon={RefreshCw} loading={isValidating} onClick={() => void mutate()}>Refresh</Button>
          </>}
        />
        <nav aria-label="Statistics reports" className="flex justify-between sm:justify-start sm:gap-x-5 border-b border-line">
          {sections.map(name => (
            <button type="button" key={name} aria-pressed={section === name} onClick={() => setSection(name)}
              className="cursor-pointer border-b-2 border-transparent py-3 text-xs min-[380px]:text-sm font-medium text-ink-subtle hover:text-foreground aria-pressed:border-accent-ink aria-pressed:text-accent-ink">
              {name}
            </button>
          ))}
        </nav>
        <Details key={`${user?.id}-${effectiveRole}-${days}-${section}`} days={days}>
        {error ? (
          <p className="py-8 text-sm" role="alert">Statistics could not load. Select Refresh to try again.</p>
        ) : data && section === "Search" && "sources" in data ? (
          <SearchReport data={data} view={view} setView={setView} />
        ) : data && section !== "Search" && "sessions" in data ? (
          <TeachingReport section={section} data={data} view={view} setView={setView} />
        ) : (
          <p className="py-8 text-sm text-ink-subtle" role="status">Loading statistics…</p>
        )}
        </Details>
      </PageTransition>
    </PageSurface>
  );
}

export default function StatisticsPage() {
  return <AdminPageGuard><Statistics /></AdminPageGuard>;
}
