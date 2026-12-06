import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ExerciseDeleteButton } from './ExerciseDeleteButton';
function Fixture({ deleted = () => {}, neighbour = () => {} }: { deleted?: () => void; neighbour?: () => void }) {
  const [pending, setPending] = useState(false);
  return <div data-testid="actions" data-exercise-row=""><button onClick={neighbour}>Neighbour</button><ExerciseDeleteButton isPending={pending}
    onRequestDelete={() => setPending(true)} onCancelDelete={() => setPending(false)}
    onConfirmDelete={() => { deleted(); setPending(false); }} /></div>;
}
describe('Anchored exercise deletion', () => {
  it('keeps its trigger in the row and portals the confirmation', async () => {
    render(<Fixture />);
    const trigger = screen.getByRole('button', { name: 'Remove exercise' });
    fireEvent.click(trigger);
    expect(screen.getByLabelText('Remove exercise')).toBe(trigger);
    const question = screen.getByRole('dialog', { name: 'Remove this exercise?' });
    expect(screen.getByTestId('actions')).not.toContainElement(question);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel delete' })).toHaveFocus());
    fireEvent.click(screen.getByRole('button', { name: 'Cancel delete' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(trigger).toHaveFocus());
  });
  it('deletes only after explicit confirmation', () => {
    const deleted = vi.fn(); render(<Fixture deleted={deleted} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove exercise' }));
    expect(deleted).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }));
    expect(deleted).toHaveBeenCalledTimes(1);
  });
  it('cancels on Escape without deleting', async () => {
    const deleted = vi.fn(); render(<Fixture deleted={deleted} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove exercise' }));
    fireEvent.keyDown(screen.getByRole('button', { name: 'Cancel delete' }), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(deleted).not.toHaveBeenCalled();
  });
});


it('consumes a veil tap as cancellation without activating the controls underneath', () => {
  const deleted = vi.fn(), neighbour = vi.fn();
  render(<Fixture deleted={deleted} neighbour={neighbour} />);
  fireEvent.click(screen.getByRole('button', { name: 'Remove exercise' }));
  const veil = screen.getByLabelText('Cancel exercise deletion');
  expect(screen.getByTestId('actions')).toContainElement(veil);
  fireEvent.pointerDown(veil);
  expect(screen.getByRole('dialog', { name: 'Remove this exercise?' })).toBeInTheDocument();
  fireEvent.click(veil);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByLabelText('Cancel exercise deletion')).toBeNull();
  expect(deleted).not.toHaveBeenCalled();
  expect(neighbour).not.toHaveBeenCalled();
});
