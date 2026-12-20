import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout.tsx';
import { ProtectedRoute } from './components/ProtectedRoute.tsx';
import { AuthProvider } from './context/AuthContext.tsx';
import { AdminAuditLogsPage } from './pages/admin/AdminAuditLogsPage.tsx';
import { AdminCatalogPage } from './pages/admin/AdminCatalogPage.tsx';
import { AdminHotelsPage } from './pages/admin/AdminHotelsPage.tsx';
import { HotelDetailPage } from './pages/customer/HotelDetailPage.tsx';
import { MyBookingsPage } from './pages/customer/MyBookingsPage.tsx';
import { SearchPage } from './pages/customer/SearchPage.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { PartnerHotelsPage } from './pages/partner/PartnerHotelsPage.tsx';
import { PartnerReceptionPage } from './pages/partner/PartnerReceptionPage.tsx';
import { PartnerReportsPage } from './pages/partner/PartnerReportsPage.tsx';

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Layout>
          <Routes>
            <Route path="/" element={<Navigate to="/search" replace />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/search" element={<SearchPage />} />
            <Route path="/hotels/:id" element={<HotelDetailPage />} />

            {/* Role 1: CUSTOMER */}
            <Route
              path="/bookings"
              element={
                <ProtectedRoute allowedRoles={['CUSTOMER']}>
                  <MyBookingsPage />
                </ProtectedRoute>
              }
            />

            {/* Role 2: PARTNER */}
            <Route
              path="/partner/reception"
              element={
                <ProtectedRoute allowedRoles={['PARTNER']}>
                  <PartnerReceptionPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/partner/hotels"
              element={
                <ProtectedRoute allowedRoles={['PARTNER']}>
                  <PartnerHotelsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/partner/reports"
              element={
                <ProtectedRoute allowedRoles={['PARTNER']}>
                  <PartnerReportsPage />
                </ProtectedRoute>
              }
            />

            {/* Role 3: ADMIN */}
            <Route
              path="/admin/hotels"
              element={
                <ProtectedRoute allowedRoles={['ADMIN']}>
                  <AdminHotelsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/catalog"
              element={
                <ProtectedRoute allowedRoles={['ADMIN']}>
                  <AdminCatalogPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/audit-logs"
              element={
                <ProtectedRoute allowedRoles={['ADMIN']}>
                  <AdminAuditLogsPage />
                </ProtectedRoute>
              }
            />

            <Route path="*" element={<Navigate to="/search" replace />} />
          </Routes>
        </Layout>
      </BrowserRouter>
    </AuthProvider>
  );
}
export default App;
