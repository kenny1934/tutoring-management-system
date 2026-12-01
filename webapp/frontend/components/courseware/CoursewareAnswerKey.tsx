"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen } from 'lucide-react';
import { Button } from '@/components/controls';
import { Modal } from '@/components/ui/modal';
import { useCoursewarePdf } from '@/hooks/useCoursewarePdf';
import { fetchAPI } from '@/lib/api';
import { searchAnswerFile, type AnswerSearchResult } from '@/lib/answer-file-utils';
import { canonicalMaterialPath } from '@/lib/materials';
import { CanvasPdfPreview } from './CanvasPdfPreview';

function AnswerPdf({ answer, scope }: { answer: AnswerSearchResult; scope?: string }) {
  const pdf = useCoursewarePdf(answer.path, answer.fileId, scope);
  return <div className="h-[70dvh]"><CanvasPdfPreview data={pdf.data?.data} error={pdf.error}
    title="Answer key" path={answer.path} onRetry={pdf.retry} onDocumentError={pdf.recoverLocal} /></div>;
}

export function CoursewareAnswerKey({ path, scope }: { path: string; scope?: string }) {
  const canonical = canonicalMaterialPath(path) ?? path;
  const name = canonical.split(/[\\/]/).at(-1) ?? '';
  if (!/\.pdf$/i.test(name)) return null;
  const stem = name.slice(0, -4);
  if (/(?:^|[\s_(（-])(?:ans|key|answers?|marking scheme|答案)[)）]?$/i.test(stem)) return null;
  return <AnswerLookup key={JSON.stringify([canonical, scope])} path={canonical} scope={scope} />;
}

function AnswerLookup({ path, scope }: { path: string; scope?: string }) {
  const [answer, setAnswer] = useState<AnswerSearchResult | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<'closed' | 'confirm' | 'pdf'>('closed');
  const trigger = useRef<HTMLButtonElement>(null);
  const focusContent = useCallback((node: HTMLDivElement | null) => node?.focus({ preventScroll: true }), []);
  const close = () => {
    setView('closed');
    trigger.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    async function find() {
      if (path.startsWith('[Courseware Developer 中學]')) {
        const pair = await fetchAPI<{ answer: AnswerSearchResult | null }>('/materials/paired-answer', {
          method: 'POST', body: JSON.stringify({ path }), signal,
        });
        if (pair.answer) return pair.answer;
      }
      return searchAnswerFile(path, signal);
    }
    void find().then(result => { if (!signal.aborted) setAnswer(result); },
      () => { if (!signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [path, attempt]);
  if (failed) return <Button variant="quiet" size="sm" onClick={() => { setFailed(false); setAttempt(attempt + 1); }}>Retry answer lookup</Button>;
  if (!answer) return null;
  return <>
    <Button ref={trigger} aria-haspopup="dialog" variant="secondary" size="sm" icon={BookOpen} onClick={() => setView(answer.filenameOnly ? 'confirm' : 'pdf')}>
      {answer.filenameOnly ? 'Possible answer key' : 'Open answer key'}
    </Button>
    {view !== 'closed' && <Modal isOpen title={view === 'confirm' ? 'Check answer key' : 'Answer key'} size={view === 'confirm' ? 'md' : 'xl'} onClose={close}>
      <div key={view} ref={focusContent} tabIndex={-1}>
        {view === 'confirm' ? <>
          <p>This filename matches in another folder. Is it the answer key for this worksheet?</p>
          <p className="my-3 break-all text-sm">{answer.path}</p>
          <Button size="sm" onClick={() => setView('pdf')}>Open this PDF</Button>
        </> : <AnswerPdf answer={answer} scope={scope} />}
      </div>
    </Modal>}
  </>;
}
