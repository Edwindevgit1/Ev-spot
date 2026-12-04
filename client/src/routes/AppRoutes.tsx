import { BrowserRouter, Route, Routes } from "react-router";
import AdminLayout from "../components/layouts/AdminLayout";
import MainLayout from "../components/layouts/MainLayout";
import { APP_ROUTES } from "../constants/appRoutes";
import AdminDashboard from "../pages/admin/AdminDashboard";
import Home from "../pages/Home";
import NotFound from "../pages/NotFound";
import Profile from "../pages/Profile";
import AdminLogin from "../pages/auth/AdminLogin";
import ForgotPassword from "../pages/auth/ForgotPassword";
import Login from "../pages/auth/Login";
import ResetPassword from "../pages/auth/ResetPassword";
import Signup from "../pages/auth/Signup";
import VerifyEmail from "../pages/auth/VerifyEmail";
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

        <Route element={<MainLayout />}>
          <Route path={APP_ROUTES.PUBLIC.HOME} element={<Home />} />
          {/* Needs an account. */}
          <Route element={<ProtectedRoute />}>
            <Route path={APP_ROUTES.USER.PROFILE} element={<Profile />} />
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
          </Route>
        </Route>

        <Route path="*" element={<NotFound />} />
      </Routes>
    </BrowserRouter>
  );
}
