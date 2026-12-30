/** Compare calendar days in the school's local time, ignoring times of day. */
export function daysBetween(from: string, to: string) {
  return (Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / 86_400_000;
}

// Keep the status boundaries in sync with parent_communications.calculate_contact_status.
export function contactStatusForDate(
  lastContact: string | undefined,
  now: string,
  settings?: { contact_recent_days: number; contact_warning_days: number },
) {
  if (!lastContact) return "Never Contacted";
  if (!settings) return undefined;
  const days = daysBetween(lastContact, now);
  if (days >= 999) return "Never Contacted";
  if (days <= settings.contact_recent_days) return "Recent";
  if (days <= settings.contact_warning_days) return "Been a While";
  return "Contact Needed";
}
