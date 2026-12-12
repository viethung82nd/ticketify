import { PaymentProvider, Permission, Role, rolesWith, STAFF_AREA_ROLES } from '@ticketify/shared';
import { createBrowserRouter, Navigate } from 'react-router';
import { MovedTo } from '@/components/moved-to';
import { AdminLayout } from '@/components/admin/admin-layout';
import { AppLayout } from '@/components/layout/app-layout';
import { StaffHome } from '@/components/staff/staff-home';
import { StaffLayout } from '@/components/staff/staff-layout';
import { GuestOnly, RequireAuth } from '@/features/auth/route-guards';
import { AdminBookingsPage } from '@/pages/admin/admin-bookings-page';
import { AdminCinemasPage } from '@/pages/admin/admin-cinemas-page';
import { AdminCombosPage } from '@/pages/admin/admin-combos-page';
import { AdminDashboardPage } from '@/pages/admin/admin-dashboard-page';
import { AdminGenresPage } from '@/pages/admin/admin-genres-page';
import { AdminMoviesPage } from '@/pages/admin/admin-movies-page';
import { AdminPricingPage } from '@/pages/admin/admin-pricing-page';
import { AdminRoomsPage } from '@/pages/admin/admin-rooms-page';
import { AdminReviewPage } from '@/pages/admin/admin-review-page';
import { AdminSalesReportPage } from '@/pages/admin/admin-sales-report-page';
import { AdminReconciliationPage } from '@/pages/admin/admin-reconciliation-page';
import { AdminUsersPage } from '@/pages/admin/admin-users-page';
import { AdminReviewsPage } from '@/pages/admin/admin-reviews-page';
import { AdminShowtimesPage } from '@/pages/admin/admin-showtimes-page';
import { AdminVouchersPage } from '@/pages/admin/admin-vouchers-page';
import { EditMoviePage, NewMoviePage } from '@/pages/admin/movie-form-page';
import { RoomEditorPage } from '@/pages/admin/room-editor-page';
import { NewRoomPage } from '@/pages/admin/room-form-page';
import { NewShowtimePage } from '@/pages/admin/showtime-form-page';
import { BookingDetailPage } from '@/pages/booking-detail-page';
import { BookingPage } from '@/pages/booking-page';
import { HomePage } from '@/pages/home-page';
import { LoginPage } from '@/pages/login-page';
import { ManagerCinemaPage, ManagerHomePage } from '@/pages/manager/manager-pages';
import { ManagerTeamPage } from '@/pages/manager/team-page';
import { ManagerScheduleOpsPage } from '@/pages/manager/schedule-ops-page';
import { ManagerRoomOpsPage } from '@/pages/manager/room-ops-page';
import { ManagerBookingOpsPage } from '@/pages/manager/booking-ops-page';
import { ManagerPaymentIssuesPage } from '@/pages/manager/payment-issues-page';
import { ManagerInventoryPage } from '@/pages/manager/inventory-page';
import { ManagerPosShiftsPage } from '@/pages/manager/pos-shifts-page';
import { ManagerPerformancePage } from '@/pages/manager/performance-page';
import { AdminFeedbackModerationPage, ManagerFeedbackPage } from '@/pages/manager/feedback-page';
import { MovieDetailPage } from '@/pages/movie-detail-page';
import { ShowtimesPage } from '@/pages/showtimes-page';
import { MoviesPage } from '@/pages/movies-page';
import { MyBookingsPage } from '@/pages/my-bookings-page';
import { ProfilePage } from '@/pages/profile-page';
import { NotFoundPage } from '@/pages/not-found-page';
import { PaymentResultPage } from '@/pages/payment-result-page';
import { RegisterPage } from '@/pages/register-page';
import { FaqPage, RulesPage, TermsPage } from '@/pages/policy-pages';
import { CinemaDetailPage } from '@/pages/cinema-detail-page';
import { ForbiddenPage } from '@/pages/role-pages';
import { StaffCheckInPage } from '@/pages/staff-check-in-page';
import { PosPage } from '@/pages/staff/pos-page';
import { StatusPage } from '@/pages/status-page';

export const router = createBrowserRouter([
  {
    element: <AppLayout />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'movies', element: <MoviesPage /> },
      { path: 'movies/:slug', element: <MovieDetailPage /> },
      { path: 'showtimes', element: <ShowtimesPage /> },
      { path: 'rules', element: <RulesPage /> },
      { path: 'terms', element: <TermsPage /> },
      { path: 'faq', element: <FaqPage /> },
      { path: 'cinemas/:id', element: <CinemaDetailPage /> },
      { path: 'status', element: <StatusPage /> },
      { path: 'forbidden', element: <ForbiddenPage /> },
      {
        element: <GuestOnly />,
        children: [
          { path: 'login', element: <LoginPage /> },
          { path: 'register', element: <RegisterPage /> },
        ],
      },
      // The seat map is open to guests; BookingPage sends them to /login on "Tiếp tục" (holding
      // seats needs an account, PLAN §1).
      { path: 'showtimes/:id/book', element: <BookingPage /> },
      {
        element: <RequireAuth />,
        children: [
          { path: 'bookings/:id', element: <BookingDetailPage /> },
          { path: 'me/bookings', element: <MyBookingsPage /> },
          { path: 'me/profile', element: <ProfilePage /> },
          // vnp_ReturnUrl. Behind login: a guest is sent to /login with the query kept in `from`.
          { path: 'payment/result', element: <PaymentResultPage /> },
          // MoMo redirectUrl (MOMO_REDIRECT_URL), same rules.
          {
            path: 'payment/result/momo',
            element: <PaymentResultPage provider={PaymentProvider.MOMO} />,
          },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
  {
    // Counter and door screens have their own frame (docs/STAFF_PLAN.md), like the admin area.
    element: <RequireAuth roles={[...STAFF_AREA_ROLES]} />,
    children: [
      {
        element: <StaffLayout />,
        children: [
          { path: 'staff', element: <StaffHome /> },
          {
            element: <RequireAuth roles={rolesWith(Permission.POS_SELL)} />,
            children: [{ path: 'staff/pos', element: <PosPage /> }],
          },
          {
            element: <RequireAuth roles={rolesWith(Permission.CHECK_IN)} />,
            children: [{ path: 'staff/check-in', element: <StaffCheckInPage /> }],
          },
        ],
      },
    ],
  },
  {
    // Admin screens have their own frame (sidebar + breadcrumb), not the customer header.
    element: <RequireAuth roles={[Role.ADMIN]} />,
    children: [
      {
        element: <AdminLayout />,
        children: [
          { path: 'admin', element: <Navigate to="/admin/dashboard" replace /> },
          { path: 'admin/dashboard', element: <AdminDashboardPage /> },
          { path: 'admin/bookings', element: <AdminBookingsPage /> },
          { path: 'admin/movies', element: <AdminMoviesPage /> },
          { path: 'admin/movies/new', element: <NewMoviePage /> },
          { path: 'admin/movies/:id/edit', element: <EditMoviePage /> },
          { path: 'admin/genres', element: <AdminGenresPage /> },
          { path: 'admin/cinemas', element: <AdminCinemasPage /> },
          { path: 'admin/rooms', element: <AdminRoomsPage /> },
          { path: 'admin/rooms/new', element: <NewRoomPage /> },
          { path: 'admin/rooms/:id', element: <RoomEditorPage /> },
          { path: 'admin/pricing', element: <AdminPricingPage /> },
          { path: 'admin/showtimes', element: <AdminShowtimesPage /> },
          { path: 'admin/showtimes/new', element: <NewShowtimePage /> },
          { path: 'admin/combos', element: <AdminCombosPage /> },
          { path: 'admin/vouchers', element: <AdminVouchersPage /> },
          { path: 'admin/review', element: <AdminReviewPage /> },
          { path: 'admin/reports', element: <AdminSalesReportPage /> },
          { path: 'admin/reconciliation', element: <AdminReconciliationPage /> },
          { path: 'admin/users', element: <AdminUsersPage /> },
          { path: 'admin/reviews', element: <AdminReviewsPage /> },
          { path: 'admin/cinema-feedback', element: <AdminFeedbackModerationPage /> },
          { path: 'admin/profile', element: <ProfilePage /> },
        ],
      },
    ],
  },
  {
    // A cinema manager's area (docs/MULTI_CINEMA.md), in the admin frame. The room, showtime and
    // booking screens are the admin's, sending requests to /manager/cinemas/:cinemaId instead
    // (features/cinemas/workspace.ts); the server checks the assignment on each request.
    element: <RequireAuth roles={[Role.CINEMA_MANAGER, Role.ADMIN]} />,
    children: [
      {
        element: <AdminLayout />,
        children: [
          { path: 'manager', element: <ManagerHomePage /> },
          { path: 'manager/profile', element: <ProfilePage /> },
          { path: 'manager/cinemas/:cinemaId', element: <ManagerCinemaPage /> },
          { path: 'manager/cinemas/:cinemaId/rooms', element: <AdminRoomsPage /> },
          { path: 'manager/cinemas/:cinemaId/rooms/new', element: <NewRoomPage /> },
          { path: 'manager/cinemas/:cinemaId/rooms/:id', element: <RoomEditorPage /> },
          // The old "Suất chiếu" tab now lives in "Điều phối lịch": old links keep working.
          { path: 'manager/cinemas/:cinemaId/showtimes', element: <MovedTo path="../schedule" /> },
          {
            path: 'manager/cinemas/:cinemaId/showtimes/new',
            element: <MovedTo path="../../schedule/new" />,
          },
          { path: 'manager/cinemas/:cinemaId/schedule/new', element: <NewShowtimePage /> },
          { path: 'manager/cinemas/:cinemaId/bookings', element: <AdminBookingsPage /> },
          { path: 'manager/cinemas/:cinemaId/team', element: <ManagerTeamPage /> },
          { path: 'manager/cinemas/:cinemaId/schedule', element: <ManagerScheduleOpsPage /> },
          { path: 'manager/cinemas/:cinemaId/room-ops', element: <ManagerRoomOpsPage /> },
          { path: 'manager/cinemas/:cinemaId/booking-ops', element: <ManagerBookingOpsPage /> },
          {
            path: 'manager/cinemas/:cinemaId/payment-issues',
            element: <ManagerPaymentIssuesPage />,
          },
          { path: 'manager/cinemas/:cinemaId/inventory', element: <ManagerInventoryPage /> },
          { path: 'manager/cinemas/:cinemaId/pos-shifts', element: <ManagerPosShiftsPage /> },
          { path: 'manager/cinemas/:cinemaId/performance', element: <ManagerPerformancePage /> },
          { path: 'manager/cinemas/:cinemaId/feedback', element: <ManagerFeedbackPage /> },
        ],
      },
    ],
  },
]);
