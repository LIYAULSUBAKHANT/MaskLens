import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import NotificationsPage from './NotificationsPage';

const mockMarkAllNotificationsRead = vi.fn();
const mockMarkNotificationRead = vi.fn();
const mockShowToast = vi.fn();
const mockNavigate = vi.fn();

const sampleNotifications = [
  {
    id: 'n-1',
    title: 'Blocked query attempt',
    detail: 'Inference guard rejected a high-risk filter.',
    time: '2 min ago',
    category: 'Security',
    unread: true,
    link: '/security-monitoring',
  },
  {
    id: 'n-2',
    title: 'Schema scan finished',
    detail: 'All columns classified on saffron_bank.',
    time: '1 hour ago',
    category: 'System',
    unread: false,
    link: '/discovery',
  },
];

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock('../context/AppStateContext', () => ({
  useAppState: () => ({
    notifications: sampleNotifications,
    unreadNotificationCount: 1,
    markAllNotificationsRead: mockMarkAllNotificationsRead,
    markNotificationRead: mockMarkNotificationRead,
  }),
}));

vi.mock('../context/ToastContext', () => ({
  useToast: () => ({
    showToast: mockShowToast,
  }),
}));

describe('NotificationsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('uses native button controls for notification items without nested buttons', () => {
    render(
      <MemoryRouter>
        <NotificationsPage />
      </MemoryRouter>
    );

    const rowButton = screen.getByRole('button', { name: /Blocked query attempt/i });
    expect(rowButton.tagName).toBe('BUTTON');
    expect(rowButton).toHaveAttribute('type', 'button');
    expect(rowButton.querySelector('button')).toBeNull();

    fireEvent.click(rowButton);
    expect(mockMarkNotificationRead).toHaveBeenCalledTimes(1);
    expect(mockMarkNotificationRead).toHaveBeenCalledWith('n-1');
  });

  it('marks notification read and navigates when Open is clicked', () => {
    render(
      <MemoryRouter>
        <NotificationsPage />
      </MemoryRouter>
    );

    const openButtons = screen.getAllByRole('button', { name: 'Open' });
    fireEvent.click(openButtons[0]);

    expect(mockMarkNotificationRead).toHaveBeenCalledTimes(1);
    expect(mockMarkNotificationRead).toHaveBeenCalledWith('n-1');
    expect(mockNavigate).toHaveBeenCalledWith('/security-monitoring');
  });

  it('filters tabs and marks all notifications read', () => {
    render(
      <MemoryRouter>
        <NotificationsPage />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: 'System' }));
    expect(screen.queryByText('Blocked query attempt')).not.toBeInTheDocument();
    expect(screen.getByText('Schema scan finished')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Unread (1)' }));
    expect(screen.getByText('Blocked query attempt')).toBeInTheDocument();
    expect(screen.queryByText('Schema scan finished')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));
    expect(mockMarkAllNotificationsRead).toHaveBeenCalledTimes(1);
    expect(mockShowToast).toHaveBeenCalledWith('All notifications marked as read');
  });
});
