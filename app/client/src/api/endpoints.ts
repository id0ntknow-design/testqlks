import { apiRequest } from './client.ts';
import type {
  AdminAuditLogsResponse,
  AmenityCategory,
  AmenityDto,
  AuthResponsePayload,
  BookingCancelDto,
  BookingDetailDto,
  BookingHoldDto,
  BookingListItemDto,
  BookingPaymentDto,
  BookingQuoteDto,
  BookingStatus,
  CacheMeta,
  CancellationPolicyDto,
  CurrentUserProfile,
  HotelApprovalStatus,
  HotelManagementDto,
  HotelReviewsResponse,
  LocationDto,
  LocationLevel,
  LocationTreeNode,
  PaginationMeta,
  PartnerOccupancyReport,
  PartnerOverviewReport,
  PartnerPaymentsReport,
  PartnerProfileDto,
  PaymentMethod,
  PublicHotelDetailDto,
  ReviewDto,
  RoomDto,
  RoomInventoryDto,
  RoomStatus,
  RoomTypeDto,
  SearchHotelsResult,
  TodayCheckinItemDto,
} from './types.ts';

export const api = {
  // === Auth ===
  login: (body: { email: string; password: string }) =>
    apiRequest<AuthResponsePayload>('/api/v1/auth/login', { method: 'POST', body }),

  register: (body: {
    email: string;
    password: string;
    fullName: string;
    phone?: string;
    role: 'CUSTOMER' | 'PARTNER';
  }) => apiRequest<AuthResponsePayload>('/api/v1/auth/register', { method: 'POST', body }),

  getMe: (token?: string) =>
    apiRequest<CurrentUserProfile>('/api/v1/auth/me', { token }),

  // === Public Catalog & Search ===
  getLocationsTree: () =>
    apiRequest<{ cache: CacheMeta; items: LocationTreeNode[] }>('/api/v1/locations/tree'),

  getAmenities: () =>
    apiRequest<{ cache: CacheMeta; items: AmenityDto[] }>('/api/v1/amenities'),

  searchHotels: (query: {
    locationCode?: string;
    checkIn: string;
    checkOut: string;
    guests?: number;
    roomsNeeded?: number;
    amenityCodes?: string;
    starRating?: number;
    bypassCache?: boolean;
  }) => apiRequest<SearchHotelsResult>('/api/v1/hotels/search', { query }),

  getPublicHotelDetail: (hotelId: string) =>
    apiRequest<PublicHotelDetailDto>(`/api/v1/hotels/${hotelId}`),

  getHotelReviews: (hotelId: string, query?: { page?: number; pageSize?: number }) =>
    apiRequest<HotelReviewsResponse>(`/api/v1/hotels/${hotelId}/reviews`, { query }),

  // === Customer Bookings & Reviews ===
  quoteBooking: (body: {
    hotelId: string;
    checkInDate: string;
    checkOutDate: string;
    items: Array<{ roomTypeId: string; quantity: number }>;
  }) => apiRequest<BookingQuoteDto>('/api/v1/bookings/quote', { method: 'POST', body }),

  holdBooking: (body: {
    hotelId: string;
    checkInDate: string;
    checkOutDate: string;
    guestCount: number;
    holdMinutes?: number;
    items: Array<{ roomTypeId: string; quantity: number }>;
  }) => apiRequest<BookingHoldDto>('/api/v1/bookings/hold', { method: 'POST', body }),

  payBooking: (
    bookingId: string,
    body: { method: PaymentMethod },
    idempotencyKey: string,
  ) =>
    apiRequest<BookingPaymentDto>(`/api/v1/bookings/${bookingId}/pay`, {
      method: 'POST',
      body,
      idempotencyKey,
    }),

  cancelBooking: (bookingId: string, reason: string, idempotencyKey?: string) =>
    apiRequest<BookingCancelDto>(`/api/v1/bookings/${bookingId}/cancel`, {
      method: 'POST',
      body: { reason },
      idempotencyKey,
    }),

  getMyBookings: (query?: { status?: BookingStatus; page?: number; pageSize?: number }) =>
    apiRequest<{ pagination: PaginationMeta; items: BookingListItemDto[] }>(
      '/api/v1/bookings/me',
      { query },
    ),

  getBookingDetail: (bookingId: string) =>
    apiRequest<BookingDetailDto>(`/api/v1/bookings/${bookingId}`),

  createBookingReview: (bookingId: string, body: { rating: number; comment?: string }) =>
    apiRequest<ReviewDto>(`/api/v1/bookings/${bookingId}/review`, {
      method: 'POST',
      body,
    }),

  // === Partner Operations ===
  upsertPartnerProfile: (body: {
    businessName: string;
    taxCode: string;
    contactPhone: string;
  }) => apiRequest<PartnerProfileDto>('/api/v1/partner/profile', { method: 'POST', body }),

  getPartnerHotels: () =>
    apiRequest<{ items: HotelManagementDto[] }>('/api/v1/partner/hotels'),

  createPartnerHotel: (body: {
    locationId: string;
    code: string;
    name: string;
    address: string;
    description?: string | null;
    starRating: number;
    amenityIds: string[];
  }) => apiRequest<HotelManagementDto>('/api/v1/partner/hotels', { method: 'POST', body }),

  updatePartnerHotel: (
    hotelId: string,
    body: {
      locationId?: string;
      name?: string;
      address?: string;
      description?: string | null;
      starRating?: number;
      isActive?: boolean;
      amenityIds?: string[];
    },
  ) =>
    apiRequest<HotelManagementDto>(`/api/v1/partner/hotels/${hotelId}`, {
      method: 'PATCH',
      body,
    }),

  getHotelPolicies: (hotelId: string) =>
    apiRequest<{ items: CancellationPolicyDto[] }>(
      `/api/v1/partner/hotels/${hotelId}/policies`,
    ),

  createHotelPolicy: (
    hotelId: string,
    body: { name: string; freeCancelHours: number; penaltyPercent: number; isDefault?: boolean },
  ) =>
    apiRequest<CancellationPolicyDto>(`/api/v1/partner/hotels/${hotelId}/policies`, {
      method: 'POST',
      body,
    }),

  updateHotelPolicy: (
    hotelId: string,
    policyId: string,
    body: { name?: string; freeCancelHours?: number; penaltyPercent?: number; isDefault?: boolean },
  ) =>
    apiRequest<CancellationPolicyDto>(
      `/api/v1/partner/hotels/${hotelId}/policies/${policyId}`,
      { method: 'PATCH', body },
    ),

  getPartnerRoomTypes: (hotelId: string) =>
    apiRequest<{ items: RoomTypeDto[] }>(`/api/v1/partner/hotels/${hotelId}/room-types`),

  createPartnerRoomType: (
    hotelId: string,
    body: {
      code: string;
      name: string;
      description?: string | null;
      maxAdults: number;
      maxChildren: number;
      basePrice: number;
      totalRooms: number;
    },
  ) =>
    apiRequest<RoomTypeDto>(`/api/v1/partner/hotels/${hotelId}/room-types`, {
      method: 'POST',
      body,
    }),

  updatePartnerRoomType: (
    hotelId: string,
    roomTypeId: string,
    body: {
      name?: string;
      description?: string | null;
      maxAdults?: number;
      maxChildren?: number;
      basePrice?: number;
      totalRooms?: number;
      isActive?: boolean;
    },
  ) =>
    apiRequest<RoomTypeDto>(`/api/v1/partner/hotels/${hotelId}/room-types/${roomTypeId}`, {
      method: 'PATCH',
      body,
    }),

  getPartnerRooms: (roomTypeId: string) =>
    apiRequest<{ items: RoomDto[] }>(`/api/v1/partner/room-types/${roomTypeId}/rooms`),

  createPartnerRoom: (
    roomTypeId: string,
    body: { roomNumber: string; floor?: number | null; status?: RoomStatus },
  ) =>
    apiRequest<RoomDto>(`/api/v1/partner/room-types/${roomTypeId}/rooms`, {
      method: 'POST',
      body,
    }),

  updatePartnerRoom: (
    roomTypeId: string,
    roomId: string,
    body: { roomNumber?: string; floor?: number | null; status?: RoomStatus },
  ) =>
    apiRequest<RoomDto>(`/api/v1/partner/room-types/${roomTypeId}/rooms/${roomId}`, {
      method: 'PATCH',
      body,
    }),

  deletePartnerRoom: (roomTypeId: string, roomId: string) =>
    apiRequest<{ deleted: boolean; id: string }>(
      `/api/v1/partner/room-types/${roomTypeId}/rooms/${roomId}`,
      { method: 'DELETE' },
    ),

  getAvailableRoomsQ19: (roomTypeId: string, query: { checkIn: string; checkOut: string }) =>
    apiRequest<{ items: RoomDto[] }>(
      `/api/v1/partner/room-types/${roomTypeId}/available-rooms`,
      { query },
    ),

  getRoomInventory: (roomTypeId: string, query: { from: string; to: string }) =>
    apiRequest<{ items: RoomInventoryDto[] }>(
      `/api/v1/partner/room-types/${roomTypeId}/inventory`,
      { query },
    ),

  upsertRoomInventory: (
    roomTypeId: string,
    body:
      | { from: string; to: string; totalAllotment: number; nightlyPrice: number; isClosed?: boolean }
      | { items: Array<{ stayDate: string; totalAllotment: number; nightlyPrice: number; isClosed?: boolean }> },
  ) =>
    apiRequest<{ items: RoomInventoryDto[] }>(
      `/api/v1/partner/room-types/${roomTypeId}/inventory`,
      { method: 'PUT', body },
    ),

  getPartnerTodayCheckins: (query?: { hotelId?: string; date?: string }) =>
    apiRequest<{ items: TodayCheckinItemDto[] }>(
      '/api/v1/partner/bookings/today-checkins',
      { query },
    ),

  getPartnerBookings: (query?: {
    hotelId?: string;
    status?: BookingStatus;
    page?: number;
    pageSize?: number;
  }) =>
    apiRequest<{ pagination: PaginationMeta; items: BookingListItemDto[] }>(
      '/api/v1/partner/bookings',
      { query },
    ),

  checkInBooking: (bookingId: string, roomIds: string[]) =>
    apiRequest<{ bookingId: string; status: string; assignedRoomIds: string[] }>(
      `/api/v1/partner/bookings/${bookingId}/check-in`,
      { method: 'POST', body: { roomIds } },
    ),

  checkOutBooking: (bookingId: string) =>
    apiRequest<{ bookingId: string; status: string }>(
      `/api/v1/partner/bookings/${bookingId}/check-out`,
      { method: 'POST' },
    ),

  getPartnerOccupancyReport: (query?: { hotelId?: string; from?: string; to?: string }) =>
    apiRequest<PartnerOccupancyReport>('/api/v1/partner/reports/occupancy', { query }),

  getPartnerPaymentsReport: (query?: { hotelId?: string }) =>
    apiRequest<PartnerPaymentsReport>('/api/v1/partner/reports/payments', { query }),

  getPartnerOverviewReport: (query?: { hotelId?: string }) =>
    apiRequest<PartnerOverviewReport>('/api/v1/partner/reports/overview', { query }),

  // === Admin Operations ===
  getAdminHotels: (query?: { approvalStatus?: HotelApprovalStatus; isActive?: boolean }) =>
    apiRequest<{ items: HotelManagementDto[] }>('/api/v1/admin/hotels', { query }),

  updateAdminHotelApproval: (
    hotelId: string,
    body: { approvalStatus: HotelApprovalStatus; isActive?: boolean },
  ) =>
    apiRequest<HotelManagementDto>(`/api/v1/admin/hotels/${hotelId}/approval`, {
      method: 'PATCH',
      body,
    }),

  createAdminLocation: (body: {
    parentId: string | null;
    code: string;
    name: string;
    level: LocationLevel;
  }) => apiRequest<LocationDto>('/api/v1/admin/locations', { method: 'POST', body }),

  updateAdminLocation: (
    id: string,
    body: { name?: string; parentId?: string | null; level?: LocationLevel },
  ) => apiRequest<LocationDto>(`/api/v1/admin/locations/${id}`, { method: 'PATCH', body }),

  createAdminAmenity: (body: { code: string; name: string; category: AmenityCategory }) =>
    apiRequest<AmenityDto>('/api/v1/admin/amenities', { method: 'POST', body }),

  updateAdminAmenity: (
    id: string,
    body: { name?: string; category?: AmenityCategory },
  ) => apiRequest<AmenityDto>(`/api/v1/admin/amenities/${id}`, { method: 'PATCH', body }),

  releaseExpiredHolds: () =>
    apiRequest<{ releasedCount: number }>('/api/v1/admin/jobs/release-expired-holds', {
      method: 'POST',
    }),

  getAdminAuditLogs: (query?: {
    entityType?: string;
    entityId?: string;
    actorId?: string;
    action?: string;
    from?: string;
    to?: string;
    page?: number;
    pageSize?: number;
  }) => apiRequest<AdminAuditLogsResponse>('/api/v1/admin/audit-logs', { query }),
};
