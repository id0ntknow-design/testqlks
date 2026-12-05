export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'Hotel OTA Booking Platform API',
    version: '1.0.0',
    description:
      'REST API for the 3-actor (ADMIN, PARTNER, CUSTOMER), 16-table PostgreSQL 18 + Redis 7 hotel booking system.',
  },
  servers: [
    {
      url: '/',
      description: 'Current server',
    },
  ],
  tags: [
    { name: 'System', description: 'Health check and service metadata' },
    { name: 'Auth', description: 'Registration, JWT login, and current user profile' },
    { name: 'Catalog', description: 'Public and admin location tree & amenity catalog' },
    { name: 'Search', description: 'Public availability search (Q01 + Q04 + Q11 + Redis)' },
    { name: 'Hotels', description: 'Public hotel details, partner hotel management, and admin approval' },
    { name: 'Rooms', description: 'Partner policies, room types, physical rooms (Q19), and room inventory (BR06)' },
    { name: 'Bookings', description: '5 atomic Stored Procedure booking flows, quotes, and reads' },
    { name: 'Reviews', description: 'Post-stay customer reviews (BR12)' },
    { name: 'Reports', description: 'Partner occupancy/payment/overview reports & admin audit logs' },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'JWT Bearer token containing { sub, role, email }',
      },
    },
    schemas: {
      ErrorResponse: {
        type: 'object',
        required: ['error'],
        properties: {
          error: {
            type: 'object',
            required: ['code', 'message', 'requestId'],
            properties: {
              code: { type: 'string', example: 'VALIDATION_ERROR' },
              message: { type: 'string', example: 'Validation failed' },
              details: { nullable: true },
              requestId: { type: 'string', example: 'req-8a3f1c' },
            },
          },
        },
      },
      RegisterRequest: {
        type: 'object',
        required: ['email', 'password', 'fullName'],
        properties: {
          email: { type: 'string', format: 'email', example: 'khach.moi@example.vn' },
          password: { type: 'string', minLength: 8, example: 'Password@123' },
          fullName: { type: 'string', minLength: 2, example: 'Nguyễn Minh Khôi' },
          phone: { type: 'string', example: '0912345678' },
          role: {
            type: 'string',
            enum: ['CUSTOMER', 'PARTNER'],
            default: 'CUSTOMER',
            description: 'Self-registration is restricted to CUSTOMER or PARTNER (BR02)',
          },
        },
      },
      LoginRequest: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email', example: 'khach.moi@example.vn' },
          password: { type: 'string', example: 'Password@123' },
        },
      },
      PublicUser: {
        type: 'object',
        required: ['id', 'email', 'fullName', 'role'],
        properties: {
          id: { type: 'string', example: '10' },
          email: { type: 'string', format: 'email' },
          fullName: { type: 'string' },
          phone: { type: 'string', nullable: true },
          role: { type: 'string', enum: ['ADMIN', 'PARTNER', 'CUSTOMER'] },
        },
      },
      AuthResponse: {
        type: 'object',
        required: ['user', 'accessToken'],
        properties: {
          user: { $ref: '#/components/schemas/PublicUser' },
          accessToken: { type: 'string' },
        },
      },
      UserProfileResponse: {
        type: 'object',
        required: ['id', 'email', 'fullName', 'role', 'isActive', 'createdAt', 'partnerProfile'],
        properties: {
          id: { type: 'string', example: '10' },
          email: { type: 'string', format: 'email' },
          fullName: { type: 'string' },
          phone: { type: 'string', nullable: true },
          role: { type: 'string', enum: ['ADMIN', 'PARTNER', 'CUSTOMER'] },
          isActive: { type: 'boolean' },
          createdAt: { type: 'string', format: 'date-time' },
          partnerProfile: {
            type: 'object',
            nullable: true,
            properties: {
              businessName: { type: 'string' },
              taxCode: { type: 'string' },
              contactPhone: { type: 'string' },
              kycStatus: { type: 'string', enum: ['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'] },
              rejectionReason: { type: 'string', nullable: true },
            },
          },
        },
      },
      LocationDto: {
        type: 'object',
        required: ['id', 'parentId', 'code', 'name', 'level', 'createdAt'],
        properties: {
          id: { type: 'string', example: '2' },
          parentId: { type: 'string', nullable: true, example: '1' },
          code: { type: 'string', example: 'VN-HN' },
          name: { type: 'string', example: 'Thành phố Hà Nội' },
          level: { type: 'string', enum: ['COUNTRY', 'PROVINCE', 'DISTRICT', 'AREA'] },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      AmenityDto: {
        type: 'object',
        required: ['id', 'code', 'name', 'category', 'createdAt'],
        properties: {
          id: { type: 'string', example: '1' },
          code: { type: 'string', example: 'FREE_WIFI' },
          name: { type: 'string', example: 'Wi-Fi miễn phí' },
          category: {
            type: 'string',
            enum: ['GENERAL', 'ROOM', 'DINING', 'WELLNESS', 'BUSINESS', 'ACCESSIBILITY'],
          },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      PartnerProfileRequest: {
        type: 'object',
        required: ['businessName', 'taxCode', 'contactPhone'],
        properties: {
          businessName: { type: 'string', example: 'Công ty TNHH Lưu trú Ánh Dương' },
          taxCode: { type: 'string', example: '0108111222' },
          contactPhone: { type: 'string', example: '0902000002' },
        },
      },
      PartnerHotelRequest: {
        type: 'object',
        required: ['locationId', 'code', 'name', 'address', 'starRating'],
        properties: {
          locationId: { type: 'string', example: '6' },
          code: { type: 'string', example: 'HTL-HN-99' },
          name: { type: 'string', example: 'Khách sạn Phố Cổ Boutique' },
          address: { type: 'string', example: '12 Hàng Trống, Hoàn Kiếm, Hà Nội' },
          description: { type: 'string', nullable: true },
          starRating: { type: 'integer', minimum: 1, maximum: 5, example: 4 },
          amenityIds: { type: 'array', items: { type: 'string' }, example: ['1', '2'] },
        },
      },
      HotelApprovalRequest: {
        type: 'object',
        required: ['approvalStatus'],
        properties: {
          approvalStatus: {
            type: 'string',
            enum: ['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'],
          },
          isActive: { type: 'boolean' },
        },
      },
      PolicyRequest: {
        type: 'object',
        required: ['name', 'freeCancelHours', 'penaltyPercent'],
        properties: {
          name: { type: 'string', example: 'Miễn phí hủy trước 48 giờ' },
          freeCancelHours: { type: 'integer', minimum: 0, example: 48 },
          penaltyPercent: { type: 'number', minimum: 0, maximum: 100, example: 25 },
          isDefault: { type: 'boolean', default: false },
        },
      },
      RoomTypeRequest: {
        type: 'object',
        required: ['code', 'name', 'maxAdults', 'basePrice', 'totalRooms'],
        properties: {
          code: { type: 'string', example: 'DLX' },
          name: { type: 'string', example: 'Phòng Deluxe' },
          description: { type: 'string', nullable: true },
          maxAdults: { type: 'integer', minimum: 1, example: 2 },
          maxChildren: { type: 'integer', minimum: 0, default: 0, example: 1 },
          basePrice: { type: 'integer', minimum: 0, example: 1200000 },
          totalRooms: { type: 'integer', minimum: 1, example: 5 },
          isActive: { type: 'boolean', default: true },
        },
      },
      RoomRequest: {
        type: 'object',
        required: ['roomNumber'],
        properties: {
          roomNumber: { type: 'string', example: '101' },
          floor: { type: 'integer', nullable: true, example: 1 },
          status: {
            type: 'string',
            enum: ['AVAILABLE', 'OCCUPIED', 'MAINTENANCE', 'OUT_OF_SERVICE'],
            default: 'AVAILABLE',
          },
        },
      },
      UpsertInventoryRequest: {
        oneOf: [
          {
            type: 'object',
            required: ['from', 'to', 'totalAllotment', 'nightlyPrice'],
            properties: {
              from: { type: 'string', format: 'date', example: '2026-12-20' },
              to: { type: 'string', format: 'date', example: '2026-12-25' },
              totalAllotment: { type: 'integer', minimum: 0, example: 5 },
              nightlyPrice: { type: 'integer', minimum: 0, example: 1500000 },
              isClosed: { type: 'boolean', default: false },
            },
          },
          {
            type: 'object',
            required: ['items'],
            properties: {
              items: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['stayDate', 'totalAllotment', 'nightlyPrice'],
                  properties: {
                    stayDate: { type: 'string', format: 'date', example: '2026-12-20' },
                    totalAllotment: { type: 'integer', minimum: 0, example: 5 },
                    nightlyPrice: { type: 'integer', minimum: 0, example: 1500000 },
                    isClosed: { type: 'boolean', default: false },
                  },
                },
              },
            },
          },
        ],
      },
      BookingQuoteRequest: {
        type: 'object',
        required: ['hotelId', 'checkInDate', 'checkOutDate', 'items'],
        properties: {
          hotelId: { type: 'string', example: '1' },
          checkInDate: { type: 'string', format: 'date', example: '2026-12-20' },
          checkOutDate: { type: 'string', format: 'date', example: '2026-12-22' },
          items: {
            type: 'array',
            items: {
              type: 'object',
              required: ['roomTypeId', 'quantity'],
              properties: {
                roomTypeId: { type: 'string', example: '2' },
                quantity: { type: 'integer', minimum: 1, example: 1 },
              },
            },
          },
        },
      },
      BookingHoldRequest: {
        type: 'object',
        required: ['hotelId', 'checkInDate', 'checkOutDate', 'guestCount', 'items'],
        properties: {
          hotelId: { type: 'string', example: '1' },
          checkInDate: { type: 'string', format: 'date', example: '2026-12-20' },
          checkOutDate: { type: 'string', format: 'date', example: '2026-12-22' },
          guestCount: { type: 'integer', minimum: 1, example: 2 },
          holdMinutes: { type: 'integer', minimum: 1, maximum: 120, default: 15 },
          items: {
            type: 'array',
            items: {
              type: 'object',
              required: ['roomTypeId', 'quantity'],
              properties: {
                roomTypeId: { type: 'string', example: '2' },
                quantity: { type: 'integer', minimum: 1, example: 1 },
              },
            },
          },
        },
      },
      PayBookingRequest: {
        type: 'object',
        properties: {
          method: {
            type: 'string',
            enum: ['MOCK_CARD', 'MOCK_BANK_TRANSFER', 'MOCK_WALLET'],
            default: 'MOCK_CARD',
          },
        },
      },
      CancelBookingRequest: {
        type: 'object',
        properties: {
          reason: { type: 'string', example: 'Khách hàng thay đổi lịch trình' },
        },
      },
      CheckInBookingRequest: {
        type: 'object',
        required: ['roomIds'],
        properties: {
          roomIds: {
            type: 'array',
            items: { type: 'string' },
            example: ['19', '20'],
          },
        },
      },
      CreateReviewRequest: {
        type: 'object',
        required: ['rating'],
        properties: {
          rating: { type: 'integer', minimum: 1, maximum: 5, example: 5 },
          comment: { type: 'string', nullable: true, example: 'Phòng sạch đẹp, nhân viên nhiệt tình.' },
        },
      },
    },
  },
  paths: {
    '/api/v1/health': {
      get: {
        tags: ['System'],
        summary: 'Health check',
        responses: {
          200: {
            description: 'Service is running',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    status: { type: 'string', example: 'ok' },
                    timestamp: { type: 'string', format: 'date-time' },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/api/v1/auth/register': {
      post: {
        tags: ['Auth'],
        summary: 'Register a CUSTOMER or PARTNER account',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/RegisterRequest' },
            },
          },
        },
        responses: {
          201: {
            description: 'Account created',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/AuthResponse' },
              },
            },
          },
          400: {
            description: 'Validation failed or ADMIN self-registration blocked',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorResponse' },
              },
            },
          },
          409: {
            description: 'Email already exists',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorResponse' },
              },
            },
          },
        },
      },
    },
    '/api/v1/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Authenticate and receive a JWT access token',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/LoginRequest' },
            },
          },
        },
        responses: {
          200: {
            description: 'Authenticated successfully',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/AuthResponse' },
              },
            },
          },
          401: {
            description: 'Invalid email or password',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorResponse' },
              },
            },
          },
          403: {
            description: 'Account is deactivated',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorResponse' },
              },
            },
          },
        },
      },
    },
    '/api/v1/auth/me': {
      get: {
        tags: ['Auth'],
        summary: 'Get authenticated user profile and partner KYC status',
        security: [{ bearerAuth: [] }],
        responses: {
          200: {
            description: 'Current user profile',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/UserProfileResponse' },
              },
            },
          },
          401: {
            description: 'Missing or invalid JWT token',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorResponse' },
              },
            },
          },
        },
      },
    },
    '/api/v1/locations/tree': {
      get: {
        tags: ['Catalog'],
        summary: 'Get 4-tier location hierarchy (Redis cached 3600s)',
        responses: {
          200: { description: 'Hierarchical location tree' },
        },
      },
    },
    '/api/v1/admin/locations': {
      post: {
        tags: ['Catalog'],
        summary: 'Create a location and invalidate location/search caches',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['code', 'name', 'level'],
                properties: {
                  parentId: { type: 'string', nullable: true },
                  code: { type: 'string' },
                  name: { type: 'string' },
                  level: { type: 'string', enum: ['COUNTRY', 'PROVINCE', 'DISTRICT', 'AREA'] },
                },
              },
            },
          },
        },
        responses: {
          201: {
            description: 'Location created',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/LocationDto' } } },
          },
          400: { description: 'Invalid parentId or payload' },
          403: { description: 'Requires ADMIN role' },
        },
      },
    },
    '/api/v1/admin/locations/{id}': {
      patch: {
        tags: ['Catalog'],
        summary: 'Update a location and invalidate location/search caches',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: {
            description: 'Location updated',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/LocationDto' } } },
          },
          400: { description: 'Self-parent or invalid input' },
          404: { description: 'Location not found' },
        },
      },
    },
    '/api/v1/amenities': {
      get: {
        tags: ['Catalog'],
        summary: 'List shared hotel amenities (Redis cached 3600s)',
        responses: {
          200: { description: 'Amenity list' },
        },
      },
    },
    '/api/v1/admin/amenities': {
      post: {
        tags: ['Catalog'],
        summary: 'Create an amenity and invalidate amenity/search caches',
        security: [{ bearerAuth: [] }],
        responses: {
          201: {
            description: 'Amenity created',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/AmenityDto' } } },
          },
        },
      },
    },
    '/api/v1/admin/amenities/{id}': {
      patch: {
        tags: ['Catalog'],
        summary: 'Update an amenity and invalidate amenity/search caches',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: {
            description: 'Amenity updated',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/AmenityDto' } } },
          },
        },
      },
    },
    '/api/v1/hotels/search': {
      get: {
        tags: ['Search'],
        summary: 'Search available approved hotels (Q01 + Q04 recursive + Q11 relational division + Redis 60s)',
        parameters: [
          { name: 'locationCode', in: 'query', schema: { type: 'string', example: 'VN-HN' } },
          { name: 'checkIn', in: 'query', required: true, schema: { type: 'string', format: 'date' } },
          { name: 'checkOut', in: 'query', required: true, schema: { type: 'string', format: 'date' } },
          { name: 'guests', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'roomsNeeded', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'amenityCodes', in: 'query', schema: { type: 'string', example: 'FREE_WIFI,POOL' } },
          { name: 'starRating', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 5 } },
          { name: 'bypassCache', in: 'query', schema: { type: 'boolean', default: false } },
        ],
        responses: {
          200: { description: 'Matching hotels and available room types with cache hit metadata' },
          400: { description: 'Invalid search query parameters' },
        },
      },
    },
    '/api/v1/hotels/{id}': {
      get: {
        tags: ['Hotels'],
        summary: 'Public hotel details from v_public_hotel_listings (Redis cached 300s)',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: 'Public hotel listing with room types, default policy, and reviews' },
          404: { description: 'Hotel not found or not approved/active' },
        },
      },
    },
    '/api/v1/partner/profile': {
      post: {
        tags: ['Hotels'],
        summary: 'Create or update partner business profile',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/PartnerProfileRequest' },
            },
          },
        },
        responses: {
          200: { description: 'Partner profile updated' },
          201: { description: 'Partner profile created' },
          409: { description: 'Duplicate taxCode' },
        },
      },
    },
    '/api/v1/partner/hotels': {
      get: {
        tags: ['Hotels'],
        summary: 'List hotels owned by the authenticated partner (BR01)',
        security: [{ bearerAuth: [] }],
        responses: { 200: { description: 'Partner hotels list' } },
      },
      post: {
        tags: ['Hotels'],
        summary: 'Create a PENDING hotel inside withAuditActor (BR13)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/PartnerHotelRequest' },
            },
          },
        },
        responses: {
          201: { description: 'Hotel created with approvalStatus=PENDING' },
          400: { description: 'Missing partner profile or invalid location/amenities' },
        },
      },
    },
    '/api/v1/partner/hotels/{id}': {
      patch: {
        tags: ['Hotels'],
        summary: 'Update partner-owned hotel and amenities inside withAuditActor (BR01 + BR13)',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: 'Hotel updated' },
          403: { description: 'Not hotel owner (BR01)' },
          404: { description: 'Hotel not found' },
        },
      },
    },
    '/api/v1/admin/hotels': {
      get: {
        tags: ['Hotels'],
        summary: 'List all hotels for ADMIN filtered by approvalStatus/isActive',
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'approvalStatus',
            in: 'query',
            schema: { type: 'string', enum: ['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'] },
          },
          { name: 'isActive', in: 'query', schema: { type: 'boolean' } },
        ],
        responses: { 200: { description: 'Hotels list' } },
      },
    },
    '/api/v1/admin/hotels/{id}/approval': {
      patch: {
        tags: ['Hotels'],
        summary: 'Approve, reject, or suspend a hotel with audit_logs actor attribution (BR13)',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/HotelApprovalRequest' },
            },
          },
        },
        responses: {
          200: { description: 'Hotel approval status updated' },
          404: { description: 'Hotel not found' },
        },
      },
    },
    '/api/v1/partner/hotels/{hotelId}/policies': {
      get: {
        tags: ['Rooms'],
        summary: 'List cancellation policies for partner hotel',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'hotelId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Policies list' } },
      },
      post: {
        tags: ['Rooms'],
        summary: 'Create cancellation policy (single default per hotel)',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'hotelId', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/PolicyRequest' } } },
        },
        responses: { 201: { description: 'Policy created' } },
      },
    },
    '/api/v1/partner/hotels/{hotelId}/policies/{policyId}': {
      patch: {
        tags: ['Rooms'],
        summary: 'Update cancellation policy (BR07 preserves booking snapshots)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'hotelId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'policyId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { 200: { description: 'Policy updated' } },
      },
    },
    '/api/v1/partner/hotels/{hotelId}/room-types': {
      get: {
        tags: ['Rooms'],
        summary: 'List room types for partner hotel',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'hotelId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Room types list' } },
      },
      post: {
        tags: ['Rooms'],
        summary: 'Create room type for partner hotel',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'hotelId', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/RoomTypeRequest' } } },
        },
        responses: { 201: { description: 'Room type created' } },
      },
    },
    '/api/v1/partner/hotels/{hotelId}/room-types/{roomTypeId}': {
      patch: {
        tags: ['Rooms'],
        summary: 'Update room type and invalidate search/hotel caches',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'hotelId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'roomTypeId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { 200: { description: 'Room type updated' } },
      },
    },
    '/api/v1/partner/room-types/{roomTypeId}/rooms': {
      get: {
        tags: ['Rooms'],
        summary: 'List physical rooms of a room type',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'roomTypeId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Rooms list' } },
      },
      post: {
        tags: ['Rooms'],
        summary: 'Create physical room',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'roomTypeId', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/RoomRequest' } } },
        },
        responses: { 201: { description: 'Room created' } },
      },
    },
    '/api/v1/partner/room-types/{roomTypeId}/rooms/{roomId}': {
      patch: {
        tags: ['Rooms'],
        summary: 'Update physical room number, floor, or status',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'roomTypeId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'roomId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { 200: { description: 'Room updated' } },
      },
      delete: {
        tags: ['Rooms'],
        summary: 'Delete unused physical room (ON DELETE RESTRICT returns 409 if referenced)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'roomTypeId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'roomId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          200: { description: 'Room deleted' },
          409: { description: 'Room is referenced by booking_items' },
        },
      },
    },
    '/api/v1/partner/room-types/{roomTypeId}/available-rooms': {
      get: {
        tags: ['Rooms'],
        summary: 'List assignable physical rooms via Q19 (excludes maintenance and overlapping active stays)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'roomTypeId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'checkIn', in: 'query', required: true, schema: { type: 'string', format: 'date' } },
          { name: 'checkOut', in: 'query', required: true, schema: { type: 'string', format: 'date' } },
        ],
        responses: { 200: { description: 'Available physical rooms' } },
      },
    },
    '/api/v1/partner/room-types/{roomTypeId}/inventory': {
      get: {
        tags: ['Rooms'],
        summary: 'Get daily room inventory and pricing for [from, to]',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'roomTypeId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'from', in: 'query', required: true, schema: { type: 'string', format: 'date' } },
          { name: 'to', in: 'query', required: true, schema: { type: 'string', format: 'date' } },
        ],
        responses: { 200: { description: 'Daily room inventory rows' } },
      },
      put: {
        tags: ['Rooms'],
        summary: 'Bulk upsert room inventory enforcing total_allotment >= booked_count + held_count (BR06)',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'roomTypeId', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/UpsertInventoryRequest' },
            },
          },
        },
        responses: {
          200: { description: 'Upserted inventory rows' },
          400: { description: 'BR06 capacity check violated or invalid range' },
        },
      },
    },
    '/api/v1/bookings/quote': {
      post: {
        tags: ['Bookings'],
        summary: 'Calculate multi-room-type booking quote via fn_calculate_booking_quote',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/BookingQuoteRequest' } } },
        },
        responses: {
          200: { description: 'Computed quote totalAmount and nights' },
          409: { description: 'Insufficient inventory or hotel unavailable' },
        },
      },
    },
    '/api/v1/bookings/hold': {
      post: {
        tags: ['Bookings'],
        summary: 'Create atomic HOLD booking via sp_create_booking_hold and invalidate search cache',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/BookingHoldRequest' } } },
        },
        responses: {
          201: { description: 'Booking held' },
          409: { description: 'Insufficient room inventory' },
        },
      },
    },
    '/api/v1/bookings/me': {
      get: {
        tags: ['Bookings'],
        summary: 'List bookings belonging to authenticated customer',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'status', in: 'query', schema: { type: 'string' } },
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', default: 20 } },
        ],
        responses: { 200: { description: 'Customer bookings list' } },
      },
    },
    '/api/v1/bookings/{id}': {
      get: {
        tags: ['Bookings'],
        summary: 'Get booking detail with items, nightRates, and payments (BR01)',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: 'Booking detail' },
          403: { description: 'Forbidden (BR01)' },
          404: { description: 'Booking not found' },
        },
      },
    },
    '/api/v1/bookings/{id}/pay': {
      post: {
        tags: ['Bookings'],
        summary: 'Confirm booking payment idempotently via sp_confirm_booking_payment (BR01)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string' } },
        ],
        requestBody: {
          required: false,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/PayBookingRequest' } } },
        },
        responses: {
          200: { description: 'Booking payment confirmed' },
          400: { description: 'Missing/invalid Idempotency-Key or invalid payload' },
          409: { description: 'Expired hold or Idempotency-Key conflict' },
        },
      },
    },
    '/api/v1/bookings/{id}/cancel': {
      post: {
        tags: ['Bookings'],
        summary: 'Cancel pre-check-in booking via sp_cancel_booking with policy snapshot refund (BR01 + BR07)',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: false,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CancelBookingRequest' } } },
        },
        responses: {
          200: { description: 'Booking cancelled and inventory released' },
          409: { description: 'Booking cannot be cancelled in current status' },
        },
      },
    },
    '/api/v1/partner/bookings': {
      get: {
        tags: ['Bookings'],
        summary: 'List paginated bookings for hotels owned by partner (BR01, omits stay_period)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'hotelId', in: 'query', schema: { type: 'string' } },
          { name: 'status', in: 'query', schema: { type: 'string' } },
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', default: 20 } },
        ],
        responses: {
          200: { description: 'Paginated partner bookings' },
          403: { description: 'Forbidden (hotel not owned by partner)' },
        },
      },
    },
    '/api/v1/partner/bookings/today-checkins': {
      get: {
        tags: ['Bookings'],
        summary: 'List CONFIRMED check-ins for today owned by partner (Q16, BR01)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'hotelId', in: 'query', schema: { type: 'string' } },
          { name: 'date', in: 'query', schema: { type: 'string', format: 'date' } },
        ],
        responses: { 200: { description: 'Today check-ins list' } },
      },
    },
    '/api/v1/partner/bookings/{id}/check-in': {
      post: {
        tags: ['Bookings'],
        summary: 'Assign physical rooms and check in booking via sp_check_in_booking (GiST 23P01)',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CheckInBookingRequest' } } },
        },
        responses: {
          200: { description: 'Checked in successfully' },
          409: { description: 'Room schedule overlap (ROOM_SCHEDULE_OVERLAP) or invalid status' },
        },
      },
    },
    '/api/v1/partner/bookings/{id}/check-out': {
      post: {
        tags: ['Bookings'],
        summary: 'Complete stay and release rooms via sp_check_out_booking',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: 'Checked out successfully' },
          409: { description: 'Booking not CHECKED_IN' },
        },
      },
    },
    '/api/v1/admin/jobs/release-expired-holds': {
      post: {
        tags: ['Bookings'],
        summary: 'Trigger sp_release_expired_holds and bump search cache version (ADMIN)',
        security: [{ bearerAuth: [] }],
        responses: { 200: { description: 'Released expired holds count' } },
      },
    },
    '/api/v1/bookings/{id}/review': {
      post: {
        tags: ['Reviews'],
        summary: 'Submit 1-5 star review for COMPLETED booking (BR01 + BR12 trigger)',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateReviewRequest' } } },
        },
        responses: {
          201: { description: 'Review created' },
          400: { description: 'Booking is not COMPLETED' },
          409: { description: 'Duplicate review for booking' },
        },
      },
    },
    '/api/v1/hotels/{id}/reviews': {
      get: {
        tags: ['Reviews'],
        summary: 'List public reviews for an approved active hotel',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', default: 20 } },
        ],
        responses: { 200: { description: 'Paginated hotel reviews' } },
      },
    },
    '/api/v1/partner/reports/occupancy': {
      get: {
        tags: ['Reports'],
        summary: 'Partner occupancy report from v_hotel_daily_occupancy + Q09 (BR01)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'hotelId', in: 'query', schema: { type: 'string' } },
          { name: 'from', in: 'query', schema: { type: 'string', format: 'date' } },
          { name: 'to', in: 'query', schema: { type: 'string', format: 'date' } },
        ],
        responses: { 200: { description: 'Occupancy report' } },
      },
    },
    '/api/v1/partner/reports/payments': {
      get: {
        tags: ['Reports'],
        summary: 'Partner payment report from v_hotel_payment_summary + Q08 + Q10 (BR01)',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'hotelId', in: 'query', schema: { type: 'string' } }],
        responses: { 200: { description: 'Payments summary, monthly breakdown, and daily cumulative net' } },
      },
    },
    '/api/v1/partner/reports/overview': {
      get: {
        tags: ['Reports'],
        summary: 'Partner operational overview via Q13, Q14, Q17 (BR01)',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'hotelId', in: 'query', schema: { type: 'string' } }],
        responses: { 200: { description: 'Cancellation rate, monthly occupancy, unreviewed completed bookings' } },
      },
    },
    '/api/v1/admin/audit-logs': {
      get: {
        tags: ['Reports'],
        summary: 'Query paginated audit_logs with entity/actor/date filters (ADMIN, Q20)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'entityType', in: 'query', schema: { type: 'string' } },
          { name: 'entityId', in: 'query', schema: { type: 'string' } },
          { name: 'actorId', in: 'query', schema: { type: 'string' } },
          { name: 'action', in: 'query', schema: { type: 'string' } },
          { name: 'from', in: 'query', schema: { type: 'string' } },
          { name: 'to', in: 'query', schema: { type: 'string' } },
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', default: 25 } },
        ],
        responses: { 200: { description: 'Paginated audit logs' } },
      },
    },
  },
} as const;
