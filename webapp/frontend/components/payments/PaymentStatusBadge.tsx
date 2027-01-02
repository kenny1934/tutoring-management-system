import { AlertTriangle, CheckCircle2, HandCoins } from "lucide-react";
import { Badge } from "@/components/controls/badge";
import { TONES } from "@/lib/tones";
import { cn } from "@/lib/utils";

interface Props {
  status: string;
  className?: string;
  plain?: boolean;
}

export function PaymentStatusBadge({ status, className, plain }: Props) {
  if (!status) return null;
  const tone =
    status === "Paid"
      ? "success"
      : status === "Overdue"
        ? "danger"
        : status === "Unpaid" || status === "Partially paid"
          ? "warning"
          : "neutral";
  const Icon =
    tone === "success" ? CheckCircle2 : tone === "danger" ? AlertTriangle : tone === "warning" ? HandCoins : null;
  const label = (
    <>
      {Icon && <Icon size={13} aria-hidden="true" />}
      {status}
    </>
  );
  if (plain) {
    return (
      <span className={cn("inline-flex items-center gap-1 text-sm font-medium", TONES[tone].text, className)}>
        {label}
      </span>
    );
  }
  return (
    <Badge tone={tone} className={className}>
      {label}
    </Badge>
  );
}
