import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import AdminLayout from "../components/layouts/AdminLayout";
import { APP_ROUTES } from "../constants/appRoutes";
import AdminDashboard from "../pages/admin/AdminDashboard";
import AdminLogin from "../pages/auth/AdminLogin";
import AdminPublicRoute from "./AdminPublicRoute";
import AdminRoute from "./AdminRoute";

export default function AppRoutes() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<AdminPublicRoute />}>
          <Route path={APP_ROUTES.PUBLIC.LOGIN} element={<AdminLogin />} />
        </Route>

        <Route element={<AdminRoute />}>
          <Route element={<AdminLayout />}>
            <Route path={APP_ROUTES.ADMIN.DASHBOARD} element={<AdminDashboard />} />
          </Route>
        </Route>

        <Route path="*" element={<Navigate to={APP_ROUTES.ADMIN.DASHBOARD} replace />} />
      </Routes>
    </BrowserRouter>
  );
}
