import { useEffect, useId, useState } from 'react';
import { Button, Field, Input } from '@/components/controls';
import { billingAPI } from '@/lib/billing-api';
import { checkBankRun } from '@/lib/billing-bank-runs';
import { checkBankExportPreview } from '@/lib/billing-bank-export';
import { formatMOP, plural } from '@/lib/formatters';
import type { BillingBankRunDetail, BillingPaymentDetail } from '@/types/billing';

type FileRef = NonNullable<BillingPaymentDetail['receipt_bank_file']>;
export type UploadConfirmation = { batch: string; summary?: string };

export function ReceiptUpload({ file, paymentId, busy, onBack, onConfirm }: {
  file: FileRef; paymentId: string; busy: boolean;
  onBack: () => void; onConfirm: (data: UploadConfirmation) => void;
}) {
  const [run, setRun] = useState<BillingBankRunDetail>();
  const [error, setError] = useState('');
  const [batch, setBatch] = useState('');
  const [checked, setChecked] = useState(false);
  const batchId = useId();
  const retry = file.stage === 'retry';
  useEffect(() => {
    const abort = new AbortController();
    billingAPI.bankRun(file.run_id, abort.signal).then(result => {
      if (abort.signal.aborted) return;
      checkBankRun(result, file.run_id, result);
      const summary = result.reconciliation;
      const preview = retry ? summary?.retry_file : result.export_preview;
      if (result.version !== file.version || !preview ||
        (retry ? !summary?.summary_hash || summary.closed || summary.retry_submitted : !result.can_submit) ||
        !preview.rows.some(row => row.payment_id === paymentId || row.allocations?.some(part => part.payment_id === paymentId))) {
        throw new Error('Bank file changed. Reopen this payment.');
      }
      if (retry) checkBankExportPreview(preview, result);
      setRun(result);
    }).catch(reason => {
      if (!abort.signal.aborted) setError(reason instanceof Error ? reason.message : 'Couldn’t load the bank file.');
    });
    return () => abort.abort();
  }, [file.run_id, file.version, retry, paymentId]);

  const preview = retry ? run?.reconciliation?.retry_file : run?.export_preview;
  return <div className="mt-3 space-y-3 rounded-lg border border-line bg-wash p-3 text-sm">
    <div>
      <strong>{retry ? 'Confirm retry upload' : 'Confirm bank upload'}</strong>
      {preview && <>
        <p className="break-all text-ink-subtle">{preview.filename}</p>
        <div className="mt-1 flex flex-wrap justify-between gap-2 font-medium">
          <span>{plural(preview.payment_count, 'payment')}</span>
          <span>{formatMOP(Number(preview.total_amount), 2)}</span>
        </div>
      </>}
    </div>
    {error ? <p role="alert">{error}</p> : !preview ? <p role="status">Loading bank file…</p> : <>
      {!retry && <Field label="Bank batch number (optional)" id={batchId}>
        <Input id={batchId} maxLength={100} disabled={busy} value={batch}
          onChange={event => { setBatch(event.target.value); setChecked(false); }} />
      </Field>}
      <label className="flex items-start gap-2">
        <input className="mt-1" type="checkbox" checked={checked} disabled={busy}
          onChange={event => setChecked(event.target.checked)} />
        I uploaded this file in the bank portal.
      </label>
    </>}
    <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" size="sm" disabled={busy} onClick={onBack}>Back</Button>
      {preview && <Button type="button" size="sm" variant="primary" disabled={!checked || busy} loading={busy}
        onClick={() => onConfirm({ batch: batch.trim(), summary: retry ? run?.reconciliation?.summary_hash : undefined })}>
        {retry ? 'Mark retry as uploaded' : 'Mark as uploaded'}
      </Button>}
    </div>
  </div>;
}
