import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { AlertTriangle } from 'lucide-react';
import { LABEL_CLASS, Segmented } from '@/components/controls';
import type { BillingReceiptMethod } from '@/types/billing';

export const receiptMethodLabels: Record<BillingReceiptMethod, string> = {
  autopay: 'Autopay',
  bank_transfer: 'Bank transfer',
  cash: 'Cash',
};

type ReceiptMethodProps = {
  disabled: boolean;
  student?: string;
} & (
  | { autopay: true; value: BillingReceiptMethod; onChange: (method: BillingReceiptMethod) => void }
  | { autopay: false; value: 'cash' | 'bank_transfer'; onChange: (method: 'cash' | 'bank_transfer') => void }
);

export function ReceiptMethod(props: ReceiptMethodProps) {
  const { student, disabled, value } = props;
  const label = student ? 'Payment method' : 'Received by';
  return (
    <div className="min-w-0 space-y-1">
      <span className={student ? 'block text-[13px] font-medium' : LABEL_CLASS}>{label}</span>
      <Segmented<BillingReceiptMethod> label={student ? `${label} for ${student}` : label} value={value}
        onChange={method => {
          if (props.autopay) props.onChange(method);
          else if (method !== 'autopay') props.onChange(method);
        }}
        className="flex w-full scroll-mb-3 [&>button]:flex-auto [&>button]:justify-center [&>button]:px-1.5"
        options={[
          ...(props.autopay ? [{ value: 'autopay' as const, label: receiptMethodLabels.autopay, disabled }] : []),
          { value: 'bank_transfer', label: receiptMethodLabels.bank_transfer, disabled },
          { value: 'cash', label: receiptMethodLabels.cash, disabled },
        ]} />
    </div>
  );
}

export function PaymentScopeNotice({ footer = false, bulk = false, manualAutopay, onShown }: {
  footer?: boolean;
  bulk?: boolean;
  manualAutopay: boolean;
  onShown?: () => void;
}) {
  const reduceMotion = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {manualAutopay && (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.18, ease: 'easeOut' }}
          onAnimationComplete={target => {
            if (typeof target === 'object' && 'height' in target && target.height === 'auto') onShown?.();
          }}
          className="overflow-hidden"
        >
          <div className={footer ? 'pb-2' : 'pt-3'}>
            <div role="status" aria-atomic="true"
              className="flex items-start gap-2 rounded-lg border border-amber-500/60 bg-amber-100 px-3 py-2 text-sm text-amber-950 dark:bg-amber-500/15 dark:text-amber-100">
              <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <p className="flex flex-wrap gap-x-1">
                <strong>{bulk ? 'Selected payments only.' : 'This payment only.'}</strong>
                <span>Future Autopay stays unchanged.</span>
              </p>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
