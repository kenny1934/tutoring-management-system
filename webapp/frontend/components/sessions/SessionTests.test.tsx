import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import type { UpcomingTestAlert } from "@/types";
import { SessionTests } from "./SessionTests";

const exam: UpcomingTestAlert = {
  id: 1,
  event_id: "exam",
  event_type: "Exam",
  school: "School",
  grade: "F2",
  start_date: "2027-01-08",
  days_until: 3,
  title: "Mathematics midterm on graphs, inequalities and simultaneous equations",
  description: "Chapters 2 and 3",
};
const quiz = {
  ...exam,
  id: 2,
  event_id: "quiz",
  event_type: "Quiz",
  start_date: "2027-01-12",
  days_until: 7,
  title: "Algebra",
  description: "Chapter 4",
};
const tests = [quiz, exam];

it("shows the nearest date and title first without changing the shared response", () => {
  render(<SessionTests tests={tests} docked={false} />);
  expect(screen.getByText(exam.title)).toBeVisible();
  expect(screen.getByText("Fri 8 Jan")).toHaveAttribute("datetime", exam.start_date);
  expect(screen.queryByText(quiz.title)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "1 more test" }));
  expect(screen.getByText(quiz.title)).toBeVisible();
  fireEvent.click(screen.getAllByRole("button", { name: "Syllabus" })[1]);
  expect(screen.getByText("Chapter 4")).toBeVisible();
  fireEvent.click(screen.getByText("Show fewer tests"));
  expect(screen.queryByText("Chapter 4")).toBeNull();
  expect(tests[0]).toBe(quiz);
});
it("clears the open syllabus when changing sessions and skips empty controls", () => {
  const view = render(<SessionTests key="first" tests={[exam]} docked={false} />);
  fireEvent.click(screen.getByText("Syllabus"));
  expect(screen.getByText("Chapters 2 and 3")).toBeVisible();
  view.rerender(<SessionTests key="second" tests={[exam]} docked={false} />);
  expect(screen.queryByText("Chapters 2 and 3")).toBeNull();
  view.rerender(<SessionTests key="second" tests={[{ ...exam, description: undefined }]} docked={false} />);
  expect(screen.queryByRole("button")).toBeNull();
  view.rerender(<SessionTests tests={[]} docked={false} />);
  expect(screen.queryByText(exam.title)).toBeNull();
});
it("keeps the full countdown list in the docked workspace", () => {
  render(<SessionTests tests={tests} docked />);
  expect(screen.getByText("7d")).toBeVisible();
  expect(screen.getByText("3d")).toBeVisible();
  expect(screen.getByText(quiz.title)).toBeVisible();
  expect(screen.getByText(exam.title)).toBeVisible();
  fireEvent.click(screen.getAllByTitle("Show syllabus")[0]);
  expect(screen.getByText("Chapter 4")).toBeVisible();
});
