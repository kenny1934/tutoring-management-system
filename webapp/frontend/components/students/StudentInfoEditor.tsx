"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { GraduationCap, Pencil, Plus, Trash2, User } from "lucide-react";
import { Button, IconButton } from "@/components/controls";
import { Autocomplete } from "@/components/ui/autocomplete";
import { cn, formatError } from "@/lib/utils";
import type { Student, StudentContact } from "@/types";
import { RecordSaveFeedback } from "./RecordSaveFeedback";
import layout from "./StudentProfileLayout.module.css";
import styles from "./StudentInfoEditor.module.css";

type Section = "personal" | "academic";
const academicFields = ["school", "grade", "lang_stream", "academic_stream"] as const;
const contactLabels = ["Mother", "Father", "Grandparent", "Student", "Guardian"];
const grades = ["F1", "F2", "F3", "F4", "F5", "F6", "Graduated"];

function contactsFor(student: Student) {
  return student.contacts?.length ? student.contacts : [{ phone: student.phone ?? "", label: "" }];
}

function changes(section: Section, original: Student, form: Student) {
  const patch: Partial<Student> = {};
  if (section === "academic") {
    for (const field of academicFields) {
      if ((form[field] ?? "") !== (original[field] ?? "")) patch[field] = form[field];
    }
    return patch;
  }
  if (form.student_name.trim() !== original.student_name.trim())
    patch.student_name = form.student_name.trim();
  // The API derives phone from the first contact. Never submit contacts for a name-only edit.
  const initial = contactsFor(original),
    contacts = contactsFor(form);
  if (
    contacts.length !== initial.length ||
    contacts.some(
      (contact, i) =>
        contact.phone !== initial[i].phone || (contact.label ?? "") !== (initial[i].label ?? ""),
    )
  ) {
    patch.contacts =
      contacts.length === 1 && !contacts[0].phone.trim() && !contacts[0].label?.trim() ? [] : contacts;
  }
  return patch;
}

type Draft = { section: Section; original: Student; form: Student; saving?: boolean; error?: string };

export function useStudentInfoEditor(
  student: Student | undefined,
  canEdit: boolean,
  persist: (patch: Partial<Student>) => Promise<void>,
  onSaved: (section: Section) => void,
) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const current = canEdit && draft?.original.id === student?.id ? draft : null;
  useEffect(() => {
    if (draft && !current) setDraft(null);
  }, [draft, current]);
  const patch = current ? changes(current.section, current.original, current.form) : {};
  const dirty = Object.keys(patch).length > 0;
  const invalidName = current?.section === "personal" && !current.form.student_name.trim();
  const contacts = current ? contactsFor(current.form) : [];
  const invalidPhone = !!patch.contacts?.some((c) => !c.phone.trim());
  const canSave = dirty && !invalidName && !invalidPhone && !current?.saving;
  const confirmLeave = () => !dirty || (!current?.saving && window.confirm("Discard unsaved changes?"));

  // The editor lives above the tab panel. Switching tabs keeps the draft.
  useEffect(() => {
    if (!dirty) return;
    const unload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const leave = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const link =
        event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (
        !link ||
        link.target === "_blank" ||
        link.hasAttribute("download") ||
        !/^https?:$/.test(link.protocol) ||
        link.pathname === location.pathname
      )
        return;
      if (current?.saving || !window.confirm("Discard unsaved changes?")) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", leave, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("click", leave, true);
    };
  }, [dirty, current?.saving]);

  return {
    current,
    contacts,
    dirty,
    canSave,
    invalidName,
    invalidPhone,
    confirmLeave,
    available: canEdit && !current,
    start(section: Section) {
      if (student && canEdit && !current) setDraft({ section, original: student, form: student });
    },
    cancel() {
      if (!current?.saving) setDraft(null);
    },
    update(fields: Partial<Student>) {
      setDraft((prev) =>
        prev && !prev.saving ? { ...prev, form: { ...prev.form, ...fields }, error: undefined } : prev,
      );
    },
    async save() {
      if (!current || !canSave) return;
      const pending = { ...current, saving: true, error: undefined };
      setDraft(pending);
      try {
        await persist(patch);
        setDraft((prev) => (prev === pending ? null : prev));
        onSaved(current.section);
      } catch (error) {
        setDraft((prev) =>
          prev === pending
            ? { ...current, error: formatError(error, "Couldn’t save changes. Try again.") }
            : prev,
        );
      }
    },
  };
}

type Editor = ReturnType<typeof useStudentInfoEditor>;

export function StudentInfoEditor({
  section,
  editor,
  revision,
  schools,
  children,
}: {
  section: Section;
  editor: Editor;
  revision: number;
  schools?: string[];
  children: ReactNode;
}) {
  const personal = section === "personal";
  const title = personal ? "Personal info" : "Academic info";
  const Icon = personal ? User : GraduationCap;
  const { current, dirty, contacts, invalidName, invalidPhone, canSave } = editor;
  const active = current?.section === section;
  const [discard, setDiscard] = useState(false);
  const [touched, setTouched] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const schoolField = useRef<HTMLLabelElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (active) {
      wasOpen.current = true;
      if (window.matchMedia?.("(pointer:fine)").matches)
        ref.current?.querySelector("input")?.focus({ preventScroll: true });
    } else if (wasOpen.current) {
      wasOpen.current = false;
      ref.current?.querySelector("button")?.focus({ preventScroll: true });
      setDiscard(false);
      setTouched(false);
    }
  }, [active]);
  useEffect(() => {
    if (discard) ref.current?.querySelector("footer button")?.scrollIntoView?.({ block: "nearest" });
  }, [discard]);
  const stop = () => (dirty ? setDiscard(true) : editor.cancel());
  const update = (fields: Partial<Student>) => {
    setDiscard(false);
    editor.update(fields);
  };
  const changeContact = (index: number, fields: Partial<StudentContact>) =>
    update({ contacts: contacts.map((c, i) => (i === index ? { ...c, ...fields } : c)) });
  const addContact = () => {
    update({ contacts: [...contacts, { phone: "", label: "" }] });
    requestAnimationFrame(() =>
      ref.current?.querySelectorAll<HTMLInputElement>('input[type="tel"]')[contacts.length]?.focus(),
    );
  };
  const select = (field: (typeof academicFields)[number], label: string, options: string[]) => {
    const value = current?.form[field] ?? "";
    return (
      <label>
        {label}
        <select value={value} onChange={(event) => update({ [field]: event.target.value })}>
          <option value="">{field === "academic_stream" ? "None" : "Select..."}</option>
          {value && !options.includes(value) && <option value={value}>{value}</option>}
          {options.map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
      </label>
    );
  };
  return (
    <div ref={ref} className={cn(layout.info, styles.editor, active && styles.active)}>
      <div className="flex items-center justify-between">
        <h3>
          <Icon size={16} />
          {title}
        </h3>
        {editor.available && (
          <div className={styles.editAction}>
            <RecordSaveFeedback revision={revision} />
            <Button
              variant="quiet"
              size="sm"
              icon={Pencil}
              aria-label={`Edit ${title.toLowerCase()}`}
              onClick={() => editor.start(section)}
            >
              Edit
            </Button>
          </div>
        )}
      </div>
      {active ? (
        <form
          aria-label={title}
          onSubmit={(event) => {
            event.preventDefault();
            if (!discard) void editor.save();
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !current.saving && !event.defaultPrevented) {
              // Autocomplete uses the first Escape to close its suggestions.
              if (
                schoolField.current?.contains(event.target as Node) &&
                schoolField.current.querySelector("button")
              )
                return;
              event.preventDefault();
              if (discard) setDiscard(false);
              else stop();
            }
          }}
        >
          <fieldset disabled={current.saving}>
            {personal ? (
              <>
                <label>
                  Student name *
                  <input
                    required
                    maxLength={200}
                    value={current.form.student_name}
                    onBlur={() => setTouched(true)}
                    onChange={(e) => update({ student_name: e.target.value })}
                    aria-invalid={invalidName && touched}
                  />
                </label>
                {invalidName && touched && <span role="alert">Enter a name.</span>}
                {contacts.map((c, i) => (
                  <div className={styles.contact} key={i}>
                    <label>
                      {i ? "Phone" : "Main phone"}
                      <input
                        type="tel"
                        maxLength={20}
                        value={c.phone}
                        onChange={(e) => changeContact(i, { phone: e.target.value })}
                      />
                    </label>
                    <label>
                      Label
                      <input
                        list="contact-label-presets"
                        maxLength={50}
                        value={c.label ?? ""}
                        onChange={(e) => changeContact(i, { label: e.target.value })}
                      />
                    </label>
                    {contacts.length > 1 && (
                      <IconButton
                        icon={Trash2}
                        tone="danger"
                        size="sm"
                        label={`Remove contact ${i + 1}`}
                        onClick={() => update({ contacts: contacts.filter((_, j) => j !== i) })}
                      />
                    )}
                  </div>
                ))}
                <datalist id="contact-label-presets">
                  {contactLabels.map((label) => (
                    <option key={label} value={label} />
                  ))}
                </datalist>
                {invalidPhone && <span role="alert">Enter a phone number or clear the contact.</span>}
                {contacts.length < 5 && (
                  <Button className={styles.add} variant="quiet" icon={Plus} size="sm" onClick={addContact}>
                    Add contact
                  </Button>
                )}
              </>
            ) : (
              <>
                <label ref={schoolField}>
                  School
                  <Autocomplete
                    value={current.form.school ?? ""}
                    className="w-full"
                    suggestions={current.form.school === current.original.school ? [] : (schools ?? [])}
                    onChange={(school) => update({ school })}
                  />
                </label>
                <div className={styles.study}>
                  {select("grade", "Grade", current.original.grade === "P6" ? ["P6", ...grades] : grades)}
                  {select("lang_stream", "Language stream", ["C", "E"])}
                </div>
                {select("academic_stream", "Academic stream", ["Arts", "Science", "Commerce"])}
              </>
            )}
          </fieldset>
          {current.error && <p role="alert">{current.error}</p>}
          {/* Keep the confirmation buttons distinct from the form submitter during a click. */}
          <footer key={discard ? "confirm" : "actions"}>
            {discard ? (
              <>
                <strong>Discard changes?</strong>
                <Button size="sm" variant="quiet" autoFocus onClick={() => setDiscard(false)}>
                  Keep editing
                </Button>
                <Button size="sm" variant="danger" onClick={editor.cancel}>
                  Discard
                </Button>
              </>
            ) : (
              <>
                <Button size="sm" variant="quiet" onClick={stop} disabled={current.saving}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  type="submit"
                  loading={current.saving}
                  disabled={!canSave}
                >
                  Save
                </Button>
              </>
            )}
          </footer>
        </form>
      ) : (
        <div className="space-y-3">{children}</div>
      )}
    </div>
  );
}
