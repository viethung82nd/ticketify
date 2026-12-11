import { ReprintErrorCode } from '@ticketify/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiError } from '@/test/api-error';
import { PrintTicketsButton } from './pos-lookup';

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api-client', () => ({
  apiClient: { get, post, patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

const BOOKING = '33333333-3333-4333-8333-333333333333';

beforeEach(() => {
  get.mockReset();
  post.mockReset();
});

describe('UC-M06 reprint at the counter', () => {
  it('a second print asks for the manager, then sends email, PIN and reason', async () => {
    get.mockRejectedValue(
      apiError(409, ReprintErrorCode.REPRINT_NEEDS_APPROVAL, { printCount: 1 }),
    );
    post.mockRejectedValue(apiError(409, ReprintErrorCode.TICKET_CHECKED_IN));
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PrintTicketsButton bookingId={BOOKING} />
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'In vé' }));
    const form = await screen.findByRole('form', { name: 'Duyệt in lại vé' });
    expect(form).toHaveTextContent('In lại cần quản lý duyệt');

    await user.type(screen.getByLabelText('Email quản lý'), 'manager@example.test');
    await user.type(screen.getByLabelText('Mã PIN quản lý'), '482913');
    await user.type(screen.getByLabelText('Lý do'), 'Khách làm mất vé');
    await user.click(screen.getByRole('button', { name: 'In lại' }));

    expect(post).toHaveBeenCalledWith(`/staff/bookings/${BOOKING}/reprint`, {
      managerEmail: 'manager@example.test',
      managerPin: '482913',
      reason: 'Khách làm mất vé',
    });
    expect(await screen.findByText('Có vé đã soát ở cửa.')).toBeInTheDocument();
  });
});
