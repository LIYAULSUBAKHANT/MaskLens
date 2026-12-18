import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../context/ToastContext';
import AppLayout from './AppLayout';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    currentUser: {
      id: 'u-1',
      username: 'masklens_admin',
      roles: ['ADMIN'],
      permissions: ['POLICY_VIEW', 'AUDIT_VIEW', 'AUDIT_VERIFY'],
    },
    roleId: 'ADMIN',
    roleMeta: { label: 'Administrator', shortLabel: 'ADMIN' },
    logout: vi.fn(),
  }),
}));

vi.mock('../context/AppStateContext', () => ({
  useAppState: () => ({
    unreadNotificationCount: 0,
  }),
}));

describe('AppLayout', () => {
  it('opens and closes mobile navigation overlay via accessible button', () => {
    render(
      <MemoryRouter initialEntries={['/overview']}>
        <ToastProvider>
          <AppLayout>
            <div>Page Content</div>
          </AppLayout>
        </ToastProvider>
      </MemoryRouter>
    );

    const openBtn = screen.getByRole('button', { name: /Open navigation|Open menu/i });
    fireEvent.click(openBtn);
    const closeOverlay = screen.getByRole('button', { name: 'Close navigation menu' });
    fireEvent.click(closeOverlay);
    expect(screen.queryByRole('button', { name: 'Close navigation menu' })).not.toBeInTheDocument();
  });
});
