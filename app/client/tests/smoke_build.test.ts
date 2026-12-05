import { fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ApiClientError } from '../src/api/client.ts';
import { ConflictAlertBanner } from '../src/components/ConflictAlertBanner.tsx';
import { AuthProvider } from '../src/context/AuthContext.tsx';
import { formatCountdown, formatVnd } from '../src/lib/format.ts';
import { LoginPage } from '../src/pages/LoginPage.tsx';

describe('Task 7 Frontend Smoke & Error Handling', () => {
  it('classifies PostgreSQL HTTP 409 P0002 and 23P01 conflicts accurately', () => {
    const p0002Err = new ApiClientError({
      status: 409,
      code: 'INSUFFICIENT_ROOM_INVENTORY',
      message: 'Phòng không đủ quỹ trống',
      requestId: 'req-1234',
    });
    expect(p0002Err.isConflict409).toBe(true);
    expect(p0002Err.conflictKind).toBe('INVENTORY_EXHAUSTED');

    const gistErr = new ApiClientError({
      status: 409,
      code: 'ROOM_SCHEDULE_OVERLAP',
      message: 'Trùng lịch stay_period',
      requestId: 'req-5678',
    });
    expect(gistErr.isConflict409).toBe(true);
    expect(gistErr.conflictKind).toBe('ROOM_OVERLAP');

    const missingInvErr = new ApiClientError({
      status: 409,
      code: 'MISSING_INVENTORY_CALENDAR',
      message: 'Chưa mở lịch quỹ phòng',
    });
    expect(missingInvErr.conflictKind).toBe('INVENTORY_EXHAUSTED');

    const roomUnavailErr = new ApiClientError({
      status: 409,
      code: 'ASSIGNED_ROOM_NOT_AVAILABLE',
      message: 'Phòng không sẵn sàng',
    });
    expect(roomUnavailErr.conflictKind).toBe('ROOM_UNAVAILABLE');
  });

  it('renders ConflictAlertBanner for 409 conflicts and invokes live refresh callback', () => {
    const onRefresh = vi.fn();
    const err = new ApiClientError({
      status: 409,
      code: 'ROOM_SCHEDULE_OVERLAP',
      message: 'Phòng 101 bị trùng lịch GiST',
      requestId: 'req-gist',
    });

    render(
      createElement(ConflictAlertBanner, {
        error: err,
        onRefresh,
        autoRefreshedMessage: 'Đã tải lại danh sách phòng Q19.',
      }),
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('23P01');
    expect(alert).toHaveTextContent('ROOM_SCHEDULE_OVERLAP');
    expect(alert).toHaveTextContent('Đã tải lại danh sách phòng Q19.');

    fireEvent.click(screen.getByRole('button', { name: /Làm mới dữ liệu/i }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('renders 3 Demo Role Switcher accounts on LoginPage from 08_seed_demo.sql', () => {
    render(
      createElement(
        MemoryRouter,
        null,
        createElement(AuthProvider, null, createElement(LoginPage)),
      ),
    );

    expect(screen.getByText(/an\.nguyen@example\.vn/i)).toBeInTheDocument();
    expect(screen.getByText(/doitac\.hanoi@hotelota\.vn/i)).toBeInTheDocument();
    expect(screen.getByText(/admin@hotelota\.vn/i)).toBeInTheDocument();
    expect(screen.getByText(/Demo@123456/)).toBeInTheDocument();
  });

  it('formats VND currency and countdown timers cleanly', () => {
    expect(formatVnd(4400000)).toContain('4.400.000');

    const now = Date.parse('2026-12-05T10:00:00.000Z');
    const in125s = new Date(now + 125_000).toISOString();
    expect(formatCountdown(in125s, now)).toEqual({
      remainingMs: 125_000,
      expired: false,
      formatted: '02:05',
    });

    const past = new Date(now - 5_000).toISOString();
    expect(formatCountdown(past, now).expired).toBe(true);
  });
});
