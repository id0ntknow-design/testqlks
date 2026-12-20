import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../src/api/endpoints.ts';
import { SearchPage } from '../src/pages/customer/SearchPage.tsx';

afterEach(() => vi.restoreAllMocks());

it('uses the dates from the displayed quote until the next search succeeds', async () => {
  const cache = { hit: false, redisEnabled: false };
  vi.spyOn(api, 'getLocationsTree').mockResolvedValue({ cache, items: [] });
  vi.spyOn(api, 'getAmenities').mockResolvedValue({ cache, items: [] });
  const search = vi.spyOn(api, 'searchHotels').mockResolvedValue({
    cache,
    items: [{
      hotelId: 'hotel-1',
      hotelCode: 'HTL-01',
      hotelName: 'Khách sạn Hồ Tây',
      starRating: 4,
      locationName: 'Tây Hồ',
      avgRating: 0,
      reviewCount: 0,
      amenityNames: [],
      availableRoomTypes: [
        { roomTypeId: 'room-1', code: 'DLX', name: 'Deluxe', minAvailableRooms: 3, estimatedTotalAmount: 1600000 },
        { roomTypeId: 'room-2', code: 'STD', name: 'Standard', minAvailableRooms: 2, estimatedTotalAmount: 1200000 },
      ],
    }],
  });

  render(<MemoryRouter><SearchPage /></MemoryRouter>);

  const link = await screen.findByRole('link', { name: 'Xem phòng' });
  const originalHref = link.getAttribute('href');
  const newDate = '2099-12-31';
  expect(screen.getByText('1.200.000 ₫')).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText('Trả phòng'), { target: { value: newDate } });
  expect(link).toHaveAttribute('href', originalHref);
  expect(search).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole('button', { name: 'Tìm phòng' }));
  await waitFor(() => expect(link.getAttribute('href')).toContain(`checkOut=${newDate}`));
});
