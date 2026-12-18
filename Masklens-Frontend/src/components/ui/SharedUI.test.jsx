import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { SearchCommandModal } from './SharedUI';

describe('SearchCommandModal', () => {
  it('closes on Escape key and ignores unrelated keys', () => {
    const onClose = vi.fn();
    render(
      <MemoryRouter>
        <SearchCommandModal
          open
          onClose={onClose}
          items={[{ id: '1', title: 'Overview', subtitle: 'Home', category: 'Nav', path: '/' }]}
        />
      </MemoryRouter>
    );

    const dialog = screen.getByRole('dialog', { name: 'Search screens' });
    fireEvent.keyDown(dialog, { key: 'Enter' });
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
