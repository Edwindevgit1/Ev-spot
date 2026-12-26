import { BrowserRouter, Route, Routes } from "react-router";
import AdminLayout from "../modules/admin/components/AdminLayout";
import MainLayout from "../components/layouts/MainLayout";
import { APP_ROUTES } from "../constants/appRoutes";
import AdminDashboard from "../modules/admin/pages/AdminDashboard";
import StationOwners from "../modules/admin/pages/StationOwners";
import StationReviews from "../modules/admin/pages/StationReviews";
import PaymentsAttention from "../modules/admin/pages/PaymentsAttention";
import StationReviewDetail from "../modules/admin/pages/StationReviewDetail";
import StationOwnerDetail from "../modules/admin/pages/StationOwnerDetail";
import AdminUsers from "../modules/admin/pages/AdminUsers";
import AdminSubscriptions from "../modules/admin/pages/AdminSubscriptions";
import OwnerSubscription from "../modules/subscription/pages/OwnerSubscription";
import AdminUserDetail from "../modules/admin/pages/AdminUserDetail";
import OwnerRoute from "./OwnerRoute";
import ProfileRoute from "./ProfileRoute";
import Messages from "../modules/chat/pages/Messages";
import FavoriteStations from "../modules/map/pages/FavoriteStations";
import OwnerBookings from "../modules/booking/pages/OwnerBookings";
import OwnerWalkIns from "../modules/walkin/pages/OwnerWalkIns";
import OwnerWalkInDetail from "../modules/walkin/pages/OwnerWalkInDetail";
import OwnerBookingDetail from "../modules/booking/pages/OwnerBookingDetail";
import OwnerWallet from "../modules/wallet/pages/OwnerWallet";
import HomeRoute from "./HomeRoute";
import NotFound from "../components/common/NotFound";
import { Notifications } from "../modules/notification";
import { PayoutNotice } from "../modules/subscription/components/PayoutNotice";
import { Profile } from "../modules/user";
import AdminLogin from "../modules/auth/pages/AdminLogin";
import ForgotPassword from "../modules/auth/pages/ForgotPassword";
import Login from "../modules/auth/pages/Login";
import ResetPassword from "../modules/auth/pages/ResetPassword";
import Signup from "../modules/auth/pages/Signup";
import VerifyEmail from "../modules/auth/pages/VerifyEmail";
import AdminPublicRoute from "./AdminPublicRoute";
import AdminRoute from "./AdminRoute";
import ProtectedRoute from "./ProtectedRoute";
import PublicRoute from "./PublicRoute";

/** One route table for the whole app: public and driver/owner pages, then the admin area under /admin. */
export default function AppRoutes() {
  return (
    <BrowserRouter>
      <Routes>
        {/* Login and sign-up: signed-in users are sent on. */}
        <Route element={<PublicRoute />}>
          <Route path={APP_ROUTES.PUBLIC.LOGIN} element={<Login />} />
          <Route path={APP_ROUTES.PUBLIC.SIGNUP} element={<Signup />} />
          <Route path={APP_ROUTES.PUBLIC.VERIFY_EMAIL} element={<VerifyEmail />} />
          <Route path={APP_ROUTES.PUBLIC.FORGOT_PASSWORD} element={<ForgotPassword />} />
          <Route path={APP_ROUTES.PUBLIC.RESET_PASSWORD} element={<ResetPassword />} />
        </Route>

        {/* Home is the map for signed-in users, so it brings its own layout. */}
        <Route path={APP_ROUTES.PUBLIC.HOME} element={<HomeRoute />} />

        <Route element={<MainLayout />}>
          {/* Needs an account. */}
          <Route element={<ProtectedRoute />}>
            <Route path={APP_ROUTES.USER.PROFILE} element={<ProfileRoute />} />
            <Route path={APP_ROUTES.USER.CARS} element={<Profile initialSection="cars" />} />
            <Route path={APP_ROUTES.USER.WALLET} element={<Profile initialSection="wallet" />} />
            <Route path={APP_ROUTES.USER.BOOKINGS} element={<Profile initialSection="bookings" />} />
            <Route path={APP_ROUTES.USER.FAVORITES} element={<FavoriteStations />} />
            {/* Station owners manage the bookings at their stations. */}
            <Route element={<OwnerRoute />}>
              <Route path={APP_ROUTES.USER.OWNER_PROFILE} element={<Profile />} />
              <Route path={APP_ROUTES.USER.OWNER_BOOKINGS} element={<OwnerBookings />} />
              <Route path={APP_ROUTES.USER.OWNER_WALK_INS} element={<OwnerWalkIns />} />
              <Route path={APP_ROUTES.USER.OWNER_WALK_IN_DETAIL} element={<OwnerWalkInDetail />} />
              <Route path={APP_ROUTES.USER.OWNER_BOOKING_DETAIL} element={<OwnerBookingDetail />} />
              <Route path={APP_ROUTES.USER.OWNER_WALLET} element={<OwnerWallet notice={<PayoutNotice />} />} />
              <Route path={APP_ROUTES.USER.OWNER_SUBSCRIPTION} element={<OwnerSubscription />} />
            </Route>
            <Route path={APP_ROUTES.USER.NOTIFICATIONS} element={<Notifications />} />
            <Route path={APP_ROUTES.USER.MESSAGES} element={<Messages />} />
            <Route path={APP_ROUTES.USER.MESSAGE_THREAD} element={<Messages />} />
          </Route>
        </Route>

        {/* Admin sign-in: an admin who is already signed in is sent on. */}
        <Route element={<AdminPublicRoute />}>
          <Route path={APP_ROUTES.ADMIN.LOGIN} element={<AdminLogin />} />
        </Route>

        {/* Admin pages: signed-in admins only. The server enforces the same role on every admin API. */}
        <Route element={<AdminRoute />}>
          <Route element={<AdminLayout />}>
            <Route path={APP_ROUTES.ADMIN.DASHBOARD} element={<AdminDashboard />} />
            <Route path={APP_ROUTES.ADMIN.OWNERS} element={<StationOwners />} />
            <Route path={APP_ROUTES.ADMIN.OWNER_DETAIL} element={<StationOwnerDetail />} />
            <Route path={APP_ROUTES.ADMIN.STATIONS} element={<StationReviews />} />
            <Route path={APP_ROUTES.ADMIN.STATION_DETAIL} element={<StationReviewDetail />} />
            <Route path={APP_ROUTES.ADMIN.SUBSCRIPTIONS} element={<AdminSubscriptions />} />
            <Route path={APP_ROUTES.ADMIN.PAYMENTS} element={<PaymentsAttention />} />
            <Route path={APP_ROUTES.ADMIN.USERS} element={<AdminUsers />} />
            <Route path={APP_ROUTES.ADMIN.USER_DETAIL} element={<AdminUserDetail />} />
          </Route>
        </Route>

        <Route path="*" element={<NotFound />} />
      </Routes>
    </BrowserRouter>
  );
}
