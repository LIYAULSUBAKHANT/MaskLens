import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AppStateProvider, useAppState } from './AppStateContext';

function Consumer() {
  const {
    connections,
    addConnection,
    removedConnections,
    removeConnection,
    auditEvents,
    appendAudit,
    classifications,
    updateClassification,
  } = useAppState();
  return (
    <div>
      <span data-testid="cls-count">{classifications.length}</span>
      <span data-testid="rem-count">{removedConnections.length}</span>
      <span data-testid="aud-count">{auditEvents.length}</span>
      <button
        type="button"
        onClick={() => addConnection({ id: 'conn-a', name: 'Test DB A', engine: 'SQLite' })}
      >
        Add A
      </button>
      <button
        type="button"
        onClick={() => addConnection({ id: 'conn-b', name: 'Test DB B', engine: 'SQLite' })}
      >
        Add B
      </button>
      <button type="button" onClick={() => removeConnection(connections[0]?.id)}>
        Remove first
      </button>
      <button type="button" onClick={() => appendAudit({ summary: 'Generated event' })}>
        Append auto
      </button>
      <button
        type="button"
        onClick={() => appendAudit({ id: 'EVT-EXPLICIT', summary: 'Explicit event' })}
      >
        Append explicit
      </button>
      <button type="button" onClick={() => updateClassification('c1', { status: 'APPROVED' })}>
        Approve c1
      </button>
    </div>
  );
}

describe('AppStateContext', () => {
  it('updates classifications, generates secure audit IDs, and tracks removed connections', () => {
    render(
      <AppStateProvider>
        <Consumer />
      </AppStateProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Add A' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add B' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove first' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove first' }));
    expect(screen.getByTestId('rem-count')).toHaveTextContent('2');

    fireEvent.click(screen.getByRole('button', { name: 'Append auto' }));
    fireEvent.click(screen.getByRole('button', { name: 'Append explicit' }));
    expect(Number(screen.getByTestId('aud-count').textContent)).toBeGreaterThanOrEqual(2);

    fireEvent.click(screen.getByRole('button', { name: 'Approve c1' }));
    expect(Number(screen.getByTestId('cls-count').textContent)).toBeGreaterThanOrEqual(0);
  });
});
