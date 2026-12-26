import { Field, Input } from '@/components/controls';

export function ReceiptCouponCheck({ selected, onSelect, usedOn, onDate, busy }: { selected: boolean; onSelect: (value: boolean) => void; usedOn: string; onDate: (value: string) => void; busy: boolean }) {
  return <div className="space-y-2"><label className="flex items-start gap-2 text-sm"><input type="checkbox" disabled={busy} checked={selected} onChange={event => onSelect(event.target.checked)} />The coupon was selected on this receipt in KMS.</label>{selected && <Field label="Coupon used on (optional)" id="kms-coupon-used-on"><Input type="date" disabled={busy} value={usedOn} onChange={event => onDate(event.target.value)} /></Field>}</div>;
}
export function DuplicateReceiptCheck({ checked, onChange, busy }: { checked: boolean; onChange: (value: boolean) => void; busy: boolean }) {
  return <label className="flex items-start gap-2 text-sm"><input type="checkbox" disabled={busy} checked={checked} onChange={event => onChange(event.target.checked)} />I checked KMS. This receipt number is correct for this payment.</label>;
}
