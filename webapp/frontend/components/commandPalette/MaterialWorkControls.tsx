"use client";
import { recordFeatureEvents } from "@/lib/api";
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { AlignLeft, CalendarPlus, FileText, Maximize2, Minimize2 } from 'lucide-react';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/controls';
import { materialAliasPath, type MaterialResult, type CoursewareSelection } from './MaterialSearch';
import { materialPages } from './material-pages';
import { MaterialOriginal } from './MaterialOriginal';
import { createMaterialReadingPlace, type MaterialReadingPlace } from './material-workspace';
import type { PdfFindTerm } from "@/lib/pdf-text-search";
import styles from './MaterialSearch.module.css';

const SessionSelectorModal = dynamic(() => import('@/components/sessions/SessionSelectorModal').then(module => module.SessionSelectorModal), { ssr: false });

export function MaterialWorkControls({ material, scope, canAssign, heading, answerKey, children, previewPage, reading: saved, onPageCount, expanded = false, onExpandedChange, searchTerms, onPick }: {
  onPick?: (files: CoursewareSelection[]) => void;
  searchTerms?: PdfFindTerm[]; expanded?: boolean; onExpandedChange?: (expanded: boolean) => void; onPageCount?: (count: number) => void; material: MaterialResult; scope: string; canAssign: boolean; heading?: ReactNode; answerKey?: ReactNode; children?: ReactNode; previewPage?: number | null; reading?: MaterialReadingPlace;
}) {
  const local = useRef(createMaterialReadingPlace());
  const reading = saved ?? local.current;
  const textScroll = useRef<HTMLDivElement>(null);
  const [pdfStartPage, setPdfStartPage] = useState(reading.showOriginal ? reading.pdfStartPage : material.matched_pages[0] || 1);
  const expandButton = useRef<HTMLButtonElement>(null);
  const restoreReader = () => { onExpandedChange?.(false); requestAnimationFrame(() => expandButton.current?.focus()); };
  const assignButton = useRef<HTMLButtonElement>(null);
  const [showOriginal, setShowOriginal] = useState(reading.showOriginal), [assigning, setAssigning] = useState(false), [selectingSessions, setSelectingSessions] = useState(false);
  const [count, setCount] = useState(material.page_count), [range, setRange] = useState(!onPick && material.page_count === 1 ? '1' : '');
  const [notice, setNotice] = useState('');
  const selected = materialPages(range, count);
  const wholeFile = !!onPick && !range.trim();
  const valid = wholeFile || selected !== null;
  const switchView = () => {
    if (!showOriginal) {
      reading.textTop = textScroll.current?.scrollTop ?? 0;
      const page = reading.focusPage || reading.matchPage || previewPage || material.matched_pages[0] || 1;
      if (page !== reading.pdfStartPage) reading.pdfViews.clear();
      reading.pdfStartPage = page; setPdfStartPage(page);
    }
    if (showOriginal) onExpandedChange?.(false);
    reading.showOriginal = !showOriginal; setShowOriginal(reading.showOriginal);
  };
  useLayoutEffect(() => { if (!showOriginal && textScroll.current) textScroll.current.scrollTop = reading.textTop ?? 0; }, [showOriginal, reading, children]);
  const calendarReady = useCallback(() => setAssigning(false), []);
  const closePages = () => { setAssigning(false); setSelectingSessions(false); requestAnimationFrame(() => assignButton.current?.focus()); };
  const returnToAssignment = () => { setSelectingSessions(false); requestAnimationFrame(() => assignButton.current?.focus()); };
  return <div className={styles.previewLayout} onKeyDown={event => { if (event.currentTarget.contains(event.target as Node) && event.key === "Escape" && expanded) { event.preventDefault(); event.stopPropagation(); restoreReader(); } }}>
    <div className={styles.previewHeader}>{heading}
    {material.ext === '.pdf' && <div className={styles.actions}>
      {material.ext === '.pdf' && <>
      <Button variant="secondary" size="sm" icon={showOriginal ? AlignLeft : FileText} aria-label={showOriginal ? 'Show extracted text' : 'View original PDF'} onClick={switchView}><span className={styles.actionLabel}>{showOriginal ? 'View text' : 'View PDF'}</span></Button>
      {answerKey}
      {canAssign && <Button variant="secondary" size="sm" icon={CalendarPlus} aria-label={onPick ? "Add to lesson" : "Assign to sessions"} ref={assignButton} aria-haspopup="dialog" onClick={() => { setAssigning(true); setNotice(''); }}><span className={styles.actionLabel}>{onPick ? "Add" : "Assign"}</span></Button>}
      </>}
      {showOriginal && onExpandedChange && <Button data-courseware-expand ref={expandButton} className={styles.expandReader} variant="secondary" size="sm" icon={expanded ? Minimize2 : Maximize2} aria-label={expanded ? "Restore split view" : "Expand PDF"} aria-pressed={expanded} onClick={() => expanded ? restoreReader() : onExpandedChange(true)}><span className={styles.actionLabel}>{expanded ? "Restore" : "Expand"}</span></Button>}
    </div>}
    </div>
    {showOriginal && <div className={styles.pdfContent}><MaterialOriginal searchTerms={searchTerms} material={material} scope={scope} pages={selected ?? []} initialPage={pdfStartPage} reading={reading} onPageCount={value => { setCount(value); onPageCount?.(value); }} /></div>}
    <div ref={textScroll} className={styles.previewContent} data-courseware-scroll onScroll={event => { if (!showOriginal) reading.textTop = event.currentTarget.scrollTop; }} hidden={showOriginal}>
    {notice && <p role="status">{notice}</p>}
    {children}
    </div>
    {canAssign && assigning && <Modal isOpen title={onPick ? "Add courseware" : "Assign courseware"} size="sm" onClose={closePages} footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={closePages}>Cancel</Button><Button disabled={!valid} loading={selectingSessions} onClick={() => { if (onPick) { onPick([{ path: materialAliasPath(material.nas_path), pages: wholeFile ? '' : range, pageCount: count ?? undefined, title: material.filename }]); closePages(); } else setSelectingSessions(true); }}>{onPick ? "Add to lesson" : "Choose sessions"}</Button></div>}>
      <p className="text-sm font-medium text-ink-heading mb-4 break-words">{material.filename}</p>
      <div className="flex items-end gap-3">
        <label className="flex-1 text-sm text-ink-heading">Pages<input className="mt-1 w-full rounded border border-line bg-paper px-3 py-2 text-ink-heading" aria-label="Courseware pages" value={range} placeholder={onPick ? "All pages" : "e.g. 1-3, 5"} onChange={event => setRange(event.target.value)} /></label>
        <Button variant="quiet" disabled={!onPick && !count} onClick={() => setRange(onPick ? '' : count === 1 ? '1' : `1-${count}`)}>All pages{count ? ` (${count})` : ''}</Button>
      </div>
      {range && !valid && <p role="alert">Enter page numbers within this PDF{count ? ` (1–${count})` : ', after checking its page count'}.</p>}
    </Modal>}
    {selectingSessions && selected && canAssign && <SessionSelectorModal isOpen onReady={calendarReady}
      files={[{ path: materialAliasPath(material.nas_path), pages: range, pageCount: count ?? undefined }]}
      onClose={returnToAssignment} onAssignComplete={() => { recordFeatureEvents([{ event_key: "courseware.assign" }]); setAssigning(false); setNotice('Courseware assigned.'); returnToAssignment(); }} />}
  </div>;
}
