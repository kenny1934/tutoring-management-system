"use client";

import { useState, useEffect, useMemo } from "react";
import { cn } from "@/lib/utils";
import { Button, IconButton, Input, Label, Select, Textarea } from "@/components/controls";
import { useActiveTutors } from "@/lib/hooks";
import { useAuth } from "@/contexts/AuthContext";
import { getTutorSortName } from "@/components/zen/utils/sessionSorting";
import { parentCommunicationsAPI, studentsAPI, type ParentCommunication, type ParentCommunicationCreate } from "@/lib/api";
import {
  X,
  Loader2,
  User,
  Calendar,
  FileText,
  Bell,
  Search,
} from "lucide-react";
import { getMethodIcon, getContactTypeIcon, CONTACT_METHODS, CONTACT_TYPES } from "./contact-utils";
import { StudentInfoBadges } from "@/components/ui/student-info-badges";
import {
  useFloating,
  useDismiss,
  useInteractions,
  FloatingOverlay,
  FloatingFocusManager,
} from "@floating-ui/react";
import useSWR from "swr";
import { sessionLocalTime } from "@/lib/student-session-order";
import { isHomeBranch } from "@/lib/employment";

type UserRole = 'Tutor' | 'Admin' | 'Super Admin';

interface RecordContactModalProps {
  isOpen: boolean;
  onClose: (saved?: boolean) => void;
  editingContact: ParentCommunication | null;
  preselectedStudentId: number | null;
  tutorId?: number;
  location?: string;
  /** What the type starts on for a new contact. The pages built around one
   *  kind of call pass their own, so a caller does not have to remember to
   *  change it every time and the records come out consistent. */
  defaultContactType?: string;
  // OAuth-ready props (for future integration)
  currentUserTutorId?: number;  // The tutor ID associated with the logged-in user
  currentUserRole?: UserRole;   // The role of the logged-in user
}

export function RecordContactModal({
  isOpen,
  onClose,
  editingContact,
  preselectedStudentId,
  location,
  defaultContactType = 'Progress Update',
}: RecordContactModalProps) {
  const { data: allTutors = [] } = useActiveTutors();
  const { user, isAdmin, isImpersonating, impersonatedTutor, effectiveRole } = useAuth();

  // Calculate current tutor ID (respects super admin impersonation)
  const currentTutorId = useMemo(() => {
    // If super admin is impersonating a specific tutor, use that tutor's ID
    if (isImpersonating && effectiveRole === 'Tutor' && impersonatedTutor?.id) {
      return impersonatedTutor.id;
    }
    // Otherwise find the tutor matching current user's name
    const matchingTutor = allTutors.find(t => t.tutor_name === user?.name);
    return matchingTutor?.id ?? null;
  }, [isImpersonating, effectiveRole, impersonatedTutor?.id, allTutors, user?.name]);

  // Filter tutors by location and sort by first name
  const tutors = useMemo(() => {
    let filtered = allTutors;
    if (location && location !== "All Locations") {
      filtered = filtered.filter(t => isHomeBranch(t, location));
    }
    // Sort by first name (stripping Mr/Ms/Mrs prefix)
    return [...filtered].sort((a, b) =>
      getTutorSortName(a.tutor_name).localeCompare(getTutorSortName(b.tutor_name))
    );
  }, [allTutors, location]);

  // Show location prefix when viewing all locations
  const showLocationPrefix = !location || location === "All Locations";

  // Determine if tutor selection is editable - only admin/super admin can edit
  const canEditTutor = useMemo(() => {
    return isAdmin;
  }, [isAdmin]);
  const { data: allStudents = [], isLoading: loadingStudents } = useSWR(
    isOpen ? ['students-for-contact', location] : null,
    () => studentsAPI.getAll({ location, limit: 500 }),
    { revalidateOnFocus: false }
  );

  // Fetch specific student if preselected and not found in allStudents (handles 500+ student locations)
  const { data: preselectedStudentData } = useSWR(
    isOpen && preselectedStudentId && !allStudents.some(s => s.id === preselectedStudentId)
      ? ['student-by-id', preselectedStudentId]
      : null,
    () => studentsAPI.getById(preselectedStudentId!),
    { revalidateOnFocus: false }
  );

  // Combine students: add preselected if not already in list
  const effectiveStudents = useMemo(() => {
    if (preselectedStudentData && !allStudents.some(s => s.id === preselectedStudentData.id)) {
      return [preselectedStudentData, ...allStudents];
    }
    return allStudents;
  }, [allStudents, preselectedStudentData]);

  // Form state
  const [selectedStudentId, setSelectedStudentId] = useState<number | null>(null);
  const [selectedTutorId, setSelectedTutorId] = useState<number | null>(null);
  const [contactMethod, setContactMethod] = useState('WeChat');
  const [contactType, setContactType] = useState(defaultContactType);
  const [contactDate, setContactDate] = useState('');
  const [contactTime, setContactTime] = useState('');
  const [briefNotes, setBriefNotes] = useState('');
  const [followUpNeeded, setFollowUpNeeded] = useState(false);
  const [followUpDate, setFollowUpDate] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Student search
  const [studentSearch, setStudentSearch] = useState('');
  const [showStudentDropdown, setShowStudentDropdown] = useState(false);

  // Filter students by search
  const filteredStudents = effectiveStudents.filter(s =>
    !studentSearch ||
    s.student_name.toLowerCase().includes(studentSearch.toLowerCase()) ||
    s.school_student_id?.toLowerCase().includes(studentSearch.toLowerCase())
  ).slice(0, 20);

  const selectedStudent = effectiveStudents.find(s => s.id === selectedStudentId);

  // Initialize form when opening
  useEffect(() => {
    if (isOpen) {
      if (editingContact) {
        // Editing mode
        setSelectedStudentId(editingContact.student_id);
        setSelectedTutorId(editingContact.tutor_id);
        setContactMethod(editingContact.contact_method);
        setContactType(editingContact.contact_type);
        setContactDate(editingContact.contact_date.slice(0, 10));
        setContactTime(editingContact.contact_date.slice(11, 16));
        setBriefNotes(editingContact.brief_notes || '');
        setFollowUpNeeded(editingContact.follow_up_needed ?? false);
        setFollowUpDate(editingContact.follow_up_needed ? editingContact.follow_up_date || '' : '');
      } else {
        // New contact - use current user as default tutor
        setSelectedStudentId(preselectedStudentId);
        setSelectedTutorId(currentTutorId);
        setContactMethod('WeChat');
        setContactType(defaultContactType);
        const now = sessionLocalTime();
        setContactDate(now.slice(0, 10));
        setContactTime(now.slice(-5));
        setBriefNotes('');
        setFollowUpNeeded(false);
        setFollowUpDate('');
      }
      setStudentSearch('');
      setError(null);
    }
  }, [isOpen, editingContact, preselectedStudentId, currentTutorId, defaultContactType]);

  // Floating UI
  const { refs, context } = useFloating({
    open: isOpen,
    onOpenChange: (open) => {
      if (!open) onClose(false);
    },
  });

  const dismiss = useDismiss(context, { outsidePressEvent: "mousedown" });
  const { getFloatingProps } = useInteractions([dismiss]);

  const handleSubmit = async () => {
    if (!selectedStudentId) {
      setError('Please select a student');
      return;
    }
    if (!selectedTutorId) {
      setError('Please select who contacted the parent');
      return;
    }

    if (!contactDate || !contactTime) {
      setError('Enter a date and time.');
      return;
    }

    setSaving(true);
    setError(null);

    try {
      // Contacts use local wall time, like the server's hk_now() default.
      const minute = `${contactDate}T${contactTime}`;
      const fields = {
        contact_method: contactMethod,
        contact_type: contactType,
        follow_up_needed: followUpNeeded,
      };
      const followUpBy = followUpNeeded && followUpDate ? followUpDate : null;
      if (editingContact) {
        await parentCommunicationsAPI.update(editingContact.id, {
          ...fields,
          contact_date: minute === editingContact.contact_date.slice(0, 16) ? undefined : minute,
          brief_notes: briefNotes || null,
          follow_up_date: followUpBy,
        });
      } else {
        const data: ParentCommunicationCreate = {
          ...fields, student_id: selectedStudentId, contact_date: minute,
          brief_notes: briefNotes || undefined, follow_up_date: followUpBy ?? undefined,
        };
        await parentCommunicationsAPI.create(data, selectedTutorId, user?.email || 'system');
      }

      onClose(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save contact');
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <FloatingOverlay
      className="z-50 bg-black/50 flex items-center justify-center p-4"
      lockScroll
    >
      <FloatingFocusManager context={context}>
        <div
          ref={refs.setFloating}
          {...getFloatingProps()}
          className={cn(
            "w-full sm:w-[448px] bg-white dark:bg-[#29241e] rounded-lg shadow-xl",
            "border border-line",
            "max-h-[90vh] flex flex-col"
          )}
        >
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-line bg-tint rounded-t-lg">
            <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">
              {editingContact ? 'Edit Contact Record' : 'Record Parent Contact'}
            </h2>
            <IconButton label="Close" icon={X} onClick={() => onClose(false)} />
          </div>

          {/* Content */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {/* Error */}
            {error && (
              <div className="p-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-md">
                <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
              </div>
            )}

            {/* Student Selection */}
            <div className="space-y-1.5">
              <Label htmlFor="student-search" className="flex items-center gap-1.5">
                <User className="h-4 w-4 text-accent-ink" />
                Student <span className="text-red-600">*</span>
              </Label>
              <div className="relative">
                {selectedStudent ? (
                  // Show selected student with badges
                  <div className={cn(
                    "w-full px-3 py-2",
                    "bg-white dark:bg-[#2d2618] border border-[#d4a574] dark:border-[#6b5a4a] rounded-md"
                  )}>
                    <StudentInfoBadges
                      student={{
                        student_id: selectedStudent.id,
                        student_name: selectedStudent.student_name,
                        school_student_id: selectedStudent.school_student_id,
                        grade: selectedStudent.grade,
                        lang_stream: selectedStudent.lang_stream,
                        school: selectedStudent.school,
                        home_location: selectedStudent.home_location,
                      }}
                      showLocationPrefix={showLocationPrefix}
                    />
                  </div>
                ) : (
                  // Show search input
                  <>
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-500" aria-hidden="true" />
                    <Input
                      id="student-search"
                      type="text"
                      placeholder="Search students..."
                      enterKeyHint="search" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                      aria-label="Search for a student"
                      value={studentSearch}
                      onChange={(e) => {
                        setStudentSearch(e.target.value);
                        setShowStudentDropdown(true);
                      }}
                      onFocus={() => setShowStudentDropdown(true)}
                      className="pl-9"
                    />
                  </>
                )}
                {showStudentDropdown && !selectedStudent && (
                  <div className={cn(
                    "absolute z-10 w-full mt-1 max-h-48 overflow-y-auto",
                    "bg-white dark:bg-[#29241e] border border-[#d4a574] dark:border-[#6b5a4a] rounded-md shadow-lg"
                  )}>
                    {loadingStudents ? (
                      <div className="p-3 text-center">
                        <Loader2 className="h-4 w-4 animate-spin mx-auto text-gray-500" />
                      </div>
                    ) : filteredStudents.length === 0 ? (
                      <div className="p-3 text-center text-sm text-gray-500">
                        No students found
                      </div>
                    ) : (
                      filteredStudents.map(student => (
                        <button
                          key={student.id}
                          type="button"
                          onClick={() => {
                            setSelectedStudentId(student.id);
                            setStudentSearch('');
                            setShowStudentDropdown(false);
                          }}
                          className={cn(
                            "w-full text-left px-3 py-2",
                            "hover:bg-gray-100 dark:hover:bg-gray-800"
                          )}
                        >
                          <StudentInfoBadges
                            student={{
                              student_id: student.id,
                              student_name: student.student_name,
                              school_student_id: student.school_student_id,
                              grade: student.grade,
                              lang_stream: student.lang_stream,
                              school: student.school,
                              home_location: student.home_location,
                            }}
                            showLocationPrefix={showLocationPrefix}
                          />
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
              {selectedStudent && !preselectedStudentId && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedStudentId(null);
                    setStudentSearch('');
                  }}
                  className="text-xs text-accent-ink hover:underline"
                >
                  Change student
                </button>
              )}
            </div>

            {/* Contacted By (Tutor) */}
            <div className="space-y-1.5">
              {editingContact ? (
                <>
                  <div className="flex items-center gap-1.5 text-sm font-medium">
                    <User className="h-4 w-4 text-accent-ink" aria-hidden="true" /> Contacted by
                  </div>
                  <p className="text-sm">{editingContact.tutor_name}</p>
                </>
              ) : (
                <>
                  <Label htmlFor="contacted-by" className="flex items-center gap-1.5">
                    <User className="h-4 w-4 text-accent-ink" aria-hidden="true" />
                    Contacted by <span className="text-red-600" aria-hidden="true">*</span>
                  </Label>
                  <Select
                    id="contacted-by"
                    aria-required="true"
                    value={selectedTutorId || ''}
                    onChange={(e) => setSelectedTutorId(e.target.value ? parseInt(e.target.value) : null)}
                    disabled={!canEditTutor}
                  >
                    <option value="">Select tutor...</option>
                    {tutors.map(tutor => (
                      <option key={tutor.id} value={tutor.id}>
                        {tutor.tutor_name}
                      </option>
                    ))}
                  </Select>
                  {!canEditTutor && (
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      Recording as yourself
                    </p>
                  )}
                </>
              )}
            </div>

            {/* Contact Date & Time */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="contact-date" className="flex items-center gap-1.5">
                  <Calendar className="h-4 w-4 text-accent-ink" aria-hidden="true" />
                  Date
                </Label>
                <Input
                  id="contact-date"
                  type="date"
                  value={contactDate}
                  onChange={(e) => setContactDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="contact-time">
                  Time
                </Label>
                <Input
                  id="contact-time"
                  type="time"
                  value={contactTime}
                  onChange={(e) => setContactTime(e.target.value)}
                />
              </div>
            </div>

            {/* Method & Type */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="contact-method" className="flex items-center gap-1.5">
                  <span aria-hidden="true">{getMethodIcon(contactMethod)}</span>
                  Method
                </Label>
                <Select
                  id="contact-method"
                  value={contactMethod}
                  onChange={(e) => setContactMethod(e.target.value)}
                >
                  {CONTACT_METHODS.map(method => (
                    <option key={method} value={method}>{method}</option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="contact-type" className="flex items-center gap-1.5">
                  <span aria-hidden="true">{getContactTypeIcon(contactType, "h-4 w-4")}</span>
                  Type
                </Label>
                <Select
                  id="contact-type"
                  value={contactType}
                  onChange={(e) => setContactType(e.target.value)}
                >
                  {CONTACT_TYPES.map(type => (
                    <option key={type} value={type}>{type}</option>
                  ))}
                </Select>
              </div>
            </div>

            {/* Notes */}
            <div className="space-y-1.5">
              <Label htmlFor="contact-notes" className="flex items-center gap-1.5">
                <FileText className="h-4 w-4 text-accent-ink" aria-hidden="true" />
                Notes
              </Label>
              <Textarea
                id="contact-notes"
                value={briefNotes}
                onChange={(e) => setBriefNotes(e.target.value)}
                placeholder="Brief summary of the conversation..."
                rows={3}
                className="resize-none"
              />
            </div>

            {/* Follow-up */}
            <div className="space-y-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  id="follow-up-needed"
                  type="checkbox"
                  checked={followUpNeeded}
                  onChange={(e) => setFollowUpNeeded(e.target.checked)}
                  className="rounded border-[#d4a574] text-accent-ink focus:ring-primary"
                />
                <span className="flex items-center gap-1.5 text-sm font-medium text-gray-700 dark:text-gray-300">
                  <Bell className="h-4 w-4 text-blue-600" aria-hidden="true" />
                  Follow-up needed
                </span>
              </label>

              {followUpNeeded && (
                <div className="ml-6 space-y-1.5">
                  <Label htmlFor="follow-up-date">
                    Follow-up by
                  </Label>
                  <Input
                    id="follow-up-date"
                    type="date"
                    value={followUpDate}
                    onChange={(e) => setFollowUpDate(e.target.value)}
                    min={new Date().toISOString().split('T')[0]}
                  />
                </div>
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-line bg-tint/50 rounded-b-lg">
            <Button onClick={() => onClose(false)} disabled={saving}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={handleSubmit}
              loading={saving}
              disabled={!selectedStudentId || !selectedTutorId}
            >
              {editingContact ? 'Update' : 'Save contact'}
            </Button>
          </div>
        </div>
      </FloatingFocusManager>
    </FloatingOverlay>
  );
}
