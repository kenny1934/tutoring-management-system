"use client";

import { useState, useEffect } from "react";
import { Modal } from "@/components/ui/modal";
import { Autocomplete } from "@/components/ui/autocomplete";
import { useToast } from "@/contexts/ToastContext";
import { useLocation } from "@/contexts/LocationContext";
import { User, AlertTriangle, Hash, Plus, Trash2 } from "lucide-react";
import { Button, IconButton, Field, Input, Label, Select, Segmented } from "@/components/controls";
import { studentsAPI, StudentCreate } from "@/lib/api";
import type { Student, StudentContact } from "@/types";

const GRADES = ["F1", "F2", "F3", "F4", "F5", "F6"];
// P6 is admin-only and only surfaces when prefilled (e.g. by the summer
// pre-grade flow). Keep it out of the default option list.
const ACADEMIC_STREAMS = ["Arts", "Science", "Commerce"];
const SENIOR_GRADES = ["F4", "F5", "F6"];
const CONTACT_LABEL_PRESETS = ["Mother", "Father", "Grandparent", "Student", "Guardian"];

interface DuplicateMatch {
  id: number;
  student_name: string;
  school_student_id: string | null;
  school: string | null;
  grade: string | null;
  match_reason: string;
}

interface AddStudentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: (student: Student) => void;
  initialData?: {
    student_name?: string;
    school?: string;
    grade?: string;
    lang_stream?: string;
    phone?: string;
    home_location?: string;
  };
}

export function AddStudentModal({ isOpen, onClose, onSuccess, initialData }: AddStudentModalProps) {
  const { showToast } = useToast();
  const { selectedLocation: appLocation, locations: allLocations } = useLocation();

  // Get real locations (exclude "All Locations")
  const availableLocations = allLocations.filter((l) => l !== "All Locations");

  // Determine if location should be locked to app's selection
  const isLocationLocked = appLocation !== "All Locations";

  const defaultLocation = isLocationLocked ? appLocation : availableLocations[0] || "MSA";

  // Form state
  const [studentName, setStudentName] = useState("");
  const [grade, setGrade] = useState("");
  const [school, setSchool] = useState("");
  const [contacts, setContacts] = useState<StudentContact[]>([{ phone: "", label: "" }]);
  const [homeLocation, setHomeLocation] = useState(initialData?.home_location || defaultLocation);
  const [langStream, setLangStream] = useState("");
  const [academicStream, setAcademicStream] = useState("");

  const [selectedSchool, setSelectedSchool] = useState("");
  // Track if lang stream was manually changed
  const [langStreamManuallySet, setLangStreamManuallySet] = useState(false);

  // School autocomplete
  const [allSchools, setAllSchools] = useState<string[]>([]);

  // Next ID preview
  const [nextId, setNextId] = useState<string | null>(null);

  // Duplicate detection
  const [duplicates, setDuplicates] = useState<DuplicateMatch[]>([]);

  const [duplicateCheckFailed, setDuplicateCheckFailed] = useState(false);

  // Submit state
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Show academic stream only for F4+
  const showAcademicStream = SENIOR_GRADES.includes(grade);

  // Fetch schools for autocomplete
  useEffect(() => {
    studentsAPI
      .getSchools()
      .then(setAllSchools)
      .catch(() => {
        /* non-critical */
      });
  }, []);

  // Reset form when modal closes, pre-fill when it opens
  useEffect(() => {
    if (!isOpen) {
      setStudentName("");
      setGrade("");
      setSchool("");
      setSelectedSchool("");
      setContacts([{ phone: "", label: "" }]);
      setHomeLocation(defaultLocation);
      setLangStream("");
      setAcademicStream("");
      setLangStreamManuallySet(false);
      setNextId(null);
      setDuplicates([]);
    } else if (initialData) {
      if (initialData.student_name) setStudentName(initialData.student_name);
      if (initialData.school) setSchool(initialData.school);
      if (initialData.grade) setGrade(initialData.grade);
      if (initialData.lang_stream) setLangStream(initialData.lang_stream);
      if (initialData.phone) setContacts([{ phone: initialData.phone, label: "" }]);
      if (initialData.home_location) setHomeLocation(initialData.home_location);
    }
  }, [isOpen, defaultLocation, initialData]);

  // Set location from app context when modal opens (if locked).
  // Skipped when initialData.home_location is provided — the caller's
  // explicit location wins over the sidebar filter.
  useEffect(() => {
    if (isOpen && isLocationLocked && !initialData?.home_location) {
      setHomeLocation(appLocation);
    }
  }, [isOpen, isLocationLocked, appLocation, initialData?.home_location]);

  // The first nonempty contact becomes the main phone on save.
  const mainIndex = Math.max(
    0,
    contacts.findIndex((c) => c.phone.trim()),
  );
  const mainPhone = contacts[mainIndex]?.phone.trim() || undefined;

  useEffect(() => {
    setNextId(null);
    if (!isOpen || !homeLocation) return;
    let active = true;
    studentsAPI
      .getNextId(homeLocation)
      .then(({ next_id }) => {
        if (active) setNextId(next_id);
      })
      .catch(() => {
        /* ID preview is optional. */
      });
    return () => {
      active = false;
    };
  }, [homeLocation, isOpen]);

  useEffect(() => {
    setDuplicates([]);
    setDuplicateCheckFailed(false);
    const name = studentName.trim();
    if (!isOpen || !homeLocation || name.length < 2) return;

    let active = true;
    const timer = setTimeout(() => {
      studentsAPI
        .checkDuplicates(name, homeLocation, mainPhone)
        .then(({ duplicates }) => {
          if (active) setDuplicates(duplicates);
        })
        .catch(() => {
          if (active) setDuplicateCheckFailed(true);
        });
    }, 500);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [studentName, homeLocation, mainPhone, isOpen]);

  // Clear academic stream when grade changes to non-senior
  useEffect(() => {
    if (!SENIOR_GRADES.includes(grade)) {
      setAcademicStream("");
    }
  }, [grade]);

  // Discard late suggestions after a school change or manual stream choice.
  useEffect(() => {
    if (!isOpen || !selectedSchool || langStreamManuallySet) return;
    let active = true;
    studentsAPI
      .getSchoolInfo(selectedSchool)
      .then(({ lang_stream }) => {
        if (active && lang_stream) setLangStream(lang_stream);
      })
      .catch(() => {
        /* School info is optional. */
      });
    return () => {
      active = false;
    };
  }, [isOpen, selectedSchool, langStreamManuallySet]);

  const addContact = () => {
    setContacts([...contacts, { phone: "", label: "" }]);
    requestAnimationFrame(() => document.getElementById("add-student-phone-" + contacts.length)?.focus());
  };

  const handleSubmit = async () => {
    if (!studentName.trim()) {
      showToast("Student name is required", "error");
      return;
    }

    setIsSubmitting(true);
    try {
      const validContacts = contacts.map((c) => ({ ...c, phone: c.phone.trim() })).filter((c) => c.phone);
      const data: StudentCreate = {
        student_name: studentName.trim(),
        grade: grade || undefined,
        school: school || undefined,
        phone: mainPhone,
        contacts: validContacts.length > 0 ? validContacts : undefined,
        home_location: homeLocation || undefined,
        lang_stream: langStream || undefined,
        academic_stream: showAcademicStream && academicStream ? academicStream : undefined,
      };

      const newStudent = await studentsAPI.create(data);
      showToast(
        `Student "${newStudent.student_name}" created (ID: ${newStudent.school_student_id})`,
        "success",
      );
      onSuccess?.(newStudent);
      onClose();
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Failed to create student", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      footer={
        <>
          {duplicates.length > 0 && (
            <div
              id="student-duplicate-warning"
              role="alert"
              className="max-h-28 overflow-auto [overflow-wrap:anywhere] mb-3 flex items-start gap-2 p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg text-sm"
            >
              <AlertTriangle
                className="h-4 w-4 text-amber-700 dark:text-amber-500 mt-0.5 flex-shrink-0"
                aria-hidden="true"
              />
              <div>
                <p className="font-medium text-amber-800 dark:text-amber-200">
                  Possible duplicate in {homeLocation}
                </p>
                <ul className="mt-1 space-y-1 text-amber-700 dark:text-amber-300">
                  {duplicates.map((d) => (
                    <li key={d.id}>
                      <strong>
                        {d.school_student_id} {d.student_name}
                      </strong>{" "}
                      {d.grade} {d.school}
                      <div>{d.match_reason.replace(" at this location", "")}</div>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {duplicateCheckFailed && (
            <p role="alert" className="mb-3 text-sm">
              Couldn’t check for duplicates.
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={handleSubmit}
              disabled={!studentName.trim()}
              loading={isSubmitting}
            >
              {isSubmitting
                ? "Creating..."
                : duplicates.length
                  ? "Create separate student"
                  : "Create student"}
            </Button>
          </div>
        </>
      }
      title={
        <div className="flex items-center gap-2">
          <User className="h-5 w-5 text-accent-ink" />
          <span>Add student</span>
          {nextId && (
            <span className="ml-auto flex items-center gap-1 text-sm font-normal text-muted-foreground bg-muted px-2 py-0.5 rounded">
              <Hash className="h-3.5 w-3.5" />
              {nextId}
            </span>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 items-end">
          <div>
            <Label htmlFor="add-student-name">
              Student name <span className="text-red-600">*</span>
            </Label>
            <Input
              id="add-student-name"
              type="text"
              maxLength={200}
              value={studentName}
              onChange={(e) => setStudentName(e.target.value)}
              placeholder="Enter student name"
              required
              aria-required="true"
              aria-describedby={duplicates.length > 0 ? "student-duplicate-warning" : undefined}
              autoFocus
            />
          </div>

          <Field id="add-student-location" label="Location">
            <Select
              value={homeLocation}
              onChange={(e) => setHomeLocation(e.target.value)}
              disabled={isLocationLocked && !initialData?.home_location}
            >
              {availableLocations.map((loc) => (
                <option key={loc} value={loc}>
                  {loc}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div>
          <Label>School</Label>
          <Autocomplete
            value={school}
            onChange={(value) => {
              setSchool(value);
              setSelectedSchool("");
            }}
            onSelect={(value) => {
              setSchool(value);
              setSelectedSchool(value);
            }}
            suggestions={allSchools}
            maxSuggestions={8}
            showAllWhenEmpty={false}
            blurDelayMs={200}
            placeholder="Search or enter school name"
            wrapperClassName="relative"
            className="h-8 w-full min-w-0 rounded border border-field bg-field-fill px-2.5 text-sm text-gray-900 dark:text-gray-100 placeholder:text-gray-500 dark:placeholder:text-gray-400 focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/25"
            dropdownClassName="absolute z-10 w-full mt-1 bg-field-fill border border-line-strong rounded shadow-lg max-h-40 overflow-y-auto"
            itemClassName="w-full px-3 py-2 text-left hover:bg-gray-100 dark:hover:bg-gray-700 text-sm"
            highlightClassName="bg-gray-100 dark:bg-gray-700"
          />
        </div>

        <div className="grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-2 gap-3 items-end">
          <Field id="add-student-grade" label="Grade">
            <Select value={grade} onChange={(e) => setGrade(e.target.value)}>
              <option value="">Select grade</option>
              {grade === "P6" && <option value="P6">P6</option>}
              {GRADES.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </Select>
          </Field>

          <div>
            <Label>Language stream</Label>
            <Segmented
              label="Language stream"
              value={langStream as "C" | "E"}
              onChange={(v) => {
                setLangStream(v);
                setLangStreamManuallySet(true);
              }}
              options={[
                { value: "C", label: "Chinese", title: "Chinese stream" },
                { value: "E", label: "English", title: "English stream" },
              ]}
            />
          </div>
        </div>
        {showAcademicStream && (
          <Field id="add-student-academic-stream" label="Academic stream">
            <Select value={academicStream} onChange={(e) => setAcademicStream(e.target.value)}>
              <option value="">Select stream</option>
              {ACADEMIC_STREAMS.map((as) => (
                <option key={as} value={as}>
                  {as}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {/* Contacts */}
        <div className="space-y-2">
          {contacts.map((contact, i) => (
            <div
              key={i}
              className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] has-[button]:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto] items-end gap-2"
            >
              <div>
                <Label htmlFor={"add-student-phone-" + i}>{i === mainIndex ? "Main phone" : "Phone"}</Label>
                <Input
                  id={"add-student-phone-" + i}
                  maxLength={20}
                  type="tel"
                  value={contact.phone}
                  onChange={(e) => {
                    const updated = [...contacts];
                    updated[i] = { ...updated[i], phone: e.target.value };
                    setContacts(updated);
                  }}
                  aria-label={i === mainIndex ? "Main phone" : `Phone ${i + 1}`}
                  className="w-full"
                />
              </div>
              <div>
                <Label htmlFor={"add-student-label-" + i}>Label</Label>
                <Input
                  id={"add-student-label-" + i}
                  maxLength={50}
                  list="add-student-contact-labels"
                  value={contact.label || ""}
                  onChange={(e) => {
                    const updated = [...contacts];
                    updated[i] = { ...updated[i], label: e.target.value };
                    setContacts(updated);
                  }}
                  aria-label={`Label for phone number ${i + 1}`}
                  className="w-full"
                />
              </div>
              {contacts.length > 1 && (
                <IconButton
                  label={`Remove phone ${i + 1}`}
                  icon={Trash2}
                  tone="danger"
                  onClick={() => setContacts(contacts.filter((_, j) => j !== i))}
                />
              )}
            </div>
          ))}
          <datalist id="add-student-contact-labels">
            {CONTACT_LABEL_PRESETS.map((label) => (
              <option key={label} value={label} />
            ))}
          </datalist>
          {contacts.length < 5 && (
            <Button variant="quiet" size="sm" icon={Plus} onClick={addContact}>
              Add contact
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
