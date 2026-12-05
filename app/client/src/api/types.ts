export type UserRole = 'CUSTOMER' | 'PARTNER' | 'ADMIN';

export type HotelApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';

export type BookingStatus =
  | 'HOLD'
  | 'PENDING_PAYMENT'
  | 'CONFIRMED'
  | 'CHECKED_IN'
  | 'COMPLETED'
  | 'CANCELLED';

export type PaymentMethod = 'MOCK_CARD' | 'MOCK_BANK_TRANSFER' | 'MOCK_WALLET';

export type RoomStatus = 'AVAILABLE' | 'OCCUPIED' | 'MAINTENANCE' | 'OUT_OF_SERVICE';

export type LocationLevel = 'COUNTRY' | 'PROVINCE' | 'DISTRICT' | 'AREA';

export type AmenityCategory =
  | 'GENERAL'
  | 'ROOM'
  | 'DINING'
  | 'WELLNESS'
  | 'BUSINESS'
  | 'ACCESSIBILITY';

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface CacheMeta {
  hit: boolean;
  redisEnabled: boolean;
}

export interface PublicUserSummary {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: UserRole;
}

export interface AuthResponsePayload {
  user: PublicUserSummary;
  accessToken: string;
}

export interface CurrentUserProfile extends PublicUserSummary {
  isActive: boolean;
  createdAt: string;
  partnerProfile: {
    businessName: string;
    taxCode: string;
    contactPhone: string;
    kycStatus: string;
    rejectionReason: string | null;
  } | null;
}

export interface LocationDto {
  id: string;
  parentId: string | null;
  code: string;
  name: string;
  level: LocationLevel;
  createdAt: string;
}

export interface LocationTreeNode extends LocationDto {
  children: LocationTreeNode[];
}

export interface AmenityDto {
  id: string;
  code: string;
  name: string;
  category: AmenityCategory;
  createdAt: string;
}

export interface SearchAvailableRoomTypeDto {
  roomTypeId: string;
  code: string;
  name: string;
  minAvailableRooms: number;
  estimatedTotalAmount: number;
}

export interface SearchHotelItemDto {
  hotelId: string;
  hotelCode: string;
  hotelName: string;
  starRating: number;
  locationName: string;
  avgRating: number;
  reviewCount: number;
  amenityNames: string[];
  availableRoomTypes: SearchAvailableRoomTypeDto[];
}

export interface SearchHotelsResult {
  cache: CacheMeta;
  items: SearchHotelItemDto[];
}

export interface ReviewDto {
  id: string;
  bookingId: string;
  customerId: string;
  customerName?: string;
  hotelId: string;
  rating: number;
  comment: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HotelReviewsResponse {
  hotelId: string;
  avgRating: number;
  pagination: PaginationMeta;
  items: ReviewDto[];
}

export interface PublicHotelDetailDto {
  hotelId: string;
  hotelCode: string;
  hotelName: string;
  address: string;
  description: string | null;
  starRating: number;
  avgRating: number;
  reviewCount: number;
  location: {
    id: string;
    code: string;
    name: string;
    level: string;
    parentId: string | null;
  };
  minBasePrice: number | null;
  amenityNames: string[];
  defaultCancellationPolicy: {
    id: string;
    name: string;
    freeCancelHours: number;
    penaltyPercent: number;
  } | null;
  roomTypes: Array<{
    id: string;
    code: string;
    name: string;
    description: string | null;
    maxAdults: number;
    maxChildren: number;
    basePrice: number;
    totalRooms: number;
  }>;
  reviews: Array<{
    id: string;
    rating: number;
    comment: string | null;
    customerName: string;
    createdAt: string;
  }>;
}

export interface BookingQuoteDto {
  hotelId: string;
  checkInDate: string;
  checkOutDate: string;
  nights: number;
  totalAmount: number;
}

export interface BookingHoldDto {
  bookingId: string;
  bookingCode: string;
  status: string;
  totalAmount: number;
  holdExpiresAt: string | null;
}

export interface BookingPaymentDto {
  paymentId: string;
  bookingId: string;
  status: string;
  paymentStatus: string;
}

export interface BookingCancelDto {
  bookingId: string;
  status: string;
  refundAmount: number;
}

export interface BookingItemSummaryDto {
  lineNo: number;
  roomTypeId: string;
  roomTypeCode: string;
  roomTypeName: string;
  assignedRoomId: string | null;
  assignedRoom?: {
    id: string;
    roomNumber: string;
    floor: number | null;
  } | null;
  quantity: number;
  nights: number;
  unitPriceAvg: number;
  lineTotal: number;
  isActiveStay: boolean;
}

export interface BookingListItemDto {
  id: string;
  bookingCode: string;
  hotelId: string;
  hotel: {
    id: string;
    code: string;
    name: string;
    address?: string;
    starRating?: number;
  };
  customer?: {
    id: string;
    fullName: string;
    email: string;
    phone: string | null;
  };
  checkInDate: string;
  checkOutDate: string;
  guestCount: number;
  status: BookingStatus;
  totalAmount: number;
  holdExpiresAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  items: BookingItemSummaryDto[];
  review?: { id: string; rating: number } | null;
}

export interface BookingDetailDto {
  id: string;
  bookingCode: string;
  customerId: string;
  customer: {
    id: string;
    fullName: string;
    email: string;
    phone: string | null;
  };
  hotelId: string;
  hotel: {
    id: string;
    code: string;
    name: string;
    address: string;
    starRating: number;
  };
  policySnapshot: {
    policyId: string;
    name: string;
    freeCancelHours: number;
    penaltyPercent: number;
  };
  checkInDate: string;
  checkOutDate: string;
  guestCount: number;
  status: BookingStatus;
  totalAmount: number;
  totalCharged: number;
  totalRefunded: number;
  holdExpiresAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  updatedAt: string;
  items: BookingItemSummaryDto[];
  nightRates: Array<{
    roomTypeId: string;
    stayDate: string;
    quantity: number;
    nightlyPriceSnapshot: number;
  }>;
  payments: Array<{
    id: string;
    paymentType: string;
    method: string;
    amount: number;
    status: string;
    idempotencyKey: string | null;
    paidAt: string | null;
    createdAt: string;
  }>;
  review: {
    id: string;
    rating: number;
    comment: string | null;
    createdAt: string;
  } | null;
}

export interface TodayCheckinItemDto {
  bookingId: string;
  bookingCode: string;
  status: string;
  hotelId: string;
  hotelCode: string;
  hotelName: string;
  customerName: string;
  checkInDate: string;
  checkOutDate: string;
  guestCount: number;
  totalAmount: number;
  roomsNeeded: number;
}

export interface PartnerProfileDto {
  userId: string;
  businessName: string;
  taxCode: string;
  contactPhone: string;
  kycStatus: string;
  rejectionReason: string | null;
  verifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HotelManagementDto {
  id: string;
  partnerId: string;
  locationId: string;
  location: {
    id: string;
    code: string;
    name: string;
    level: string;
  };
  code: string;
  name: string;
  address: string;
  description: string | null;
  starRating: number;
  approvalStatus: HotelApprovalStatus;
  isActive: boolean;
  amenities: Array<{
    id: string;
    code: string;
    name: string;
    category: string;
  }>;
  partner?: {
    businessName: string;
    taxCode: string;
    kycStatus: string;
  };
  createdAt: string;
  updatedAt: string;
}

export interface CancellationPolicyDto {
  id: string;
  hotelId: string;
  name: string;
  freeCancelHours: number;
  penaltyPercent: number;
  isDefault: boolean;
  createdAt: string;
}

export interface RoomTypeDto {
  id: string;
  hotelId: string;
  code: string;
  name: string;
  description: string | null;
  maxAdults: number;
  maxChildren: number;
  basePrice: number;
  totalRooms: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RoomDto {
  id: string;
  roomTypeId: string;
  roomNumber: string;
  floor: number | null;
  status: RoomStatus;
  createdAt?: string;
  updatedAt?: string;
}

export interface RoomInventoryDto {
  roomTypeId: string;
  stayDate: string;
  totalAllotment: number;
  bookedCount: number;
  heldCount: number;
  availableRooms: number;
  nightlyPrice: number;
  isClosed: boolean;
  updatedAt: string;
}

export interface PartnerOccupancyReport {
  dailyOccupancy: Array<{
    hotelId: string;
    hotelCode: string;
    hotelName: string;
    stayDate: string;
    totalAllotment: number;
    bookedCount: number;
    heldCount: number;
    availableRooms: number;
    occupancyRatePct: number;
  }>;
  soldOutRoomTypes: Array<{
    hotelId: string;
    hotelCode: string;
    roomTypeId: string;
    roomTypeCode: string;
    roomTypeName: string;
    soldOutDays: number;
  }>;
}

export interface PartnerPaymentsReport {
  hotelSummaries: Array<{
    hotelId: string;
    hotelCode: string;
    hotelName: string;
    partnerId: string;
    activeOrCompletedBookings: number;
    totalCharged: number;
    totalRefunded: number;
    netCollected: number;
  }>;
  monthlyBreakdown: Array<{
    payMonth: string;
    hotelId: string;
    hotelCode: string;
    hotelName: string;
    totalCharged: number;
    totalRefunded: number;
    netCollected: number;
  }>;
  dailyCumulative: Array<{
    hotelId: string;
    hotelCode: string;
    payDate: string;
    dailyNet: number;
    cumulativeNet: number;
  }>;
}

export interface PartnerOverviewReport {
  cancellationStats: Array<{
    hotelId: string;
    hotelCode: string;
    hotelName: string;
    totalOrders: number;
    cancelledOrders: number;
    cancelRatePct: number;
  }>;
  monthlyOccupancy: Array<{
    hotelId: string;
    hotelCode: string;
    hotelName: string;
    stayMonth: string;
    totalAllotment: number;
    totalBooked: number;
    occupancyPct: number;
  }>;
  unreviewedCompletedBookings: Array<{
    hotelId: string;
    hotelCode: string;
    hotelName: string;
    bookingId: string;
    bookingCode: string;
    checkOutDate: string;
  }>;
}

export interface AuditLogItemDto {
  id: string;
  actorId: string | null;
  actorName: string;
  actorEmail: string | null;
  actorRole: string | null;
  action: string;
  entityType: string;
  entityId: string;
  oldState: string | null;
  newState: string | null;
  oldData: unknown;
  newData: unknown;
  createdAt: string;
}

export interface AdminAuditLogsResponse {
  pagination: PaginationMeta;
  items: AuditLogItemDto[];
}
