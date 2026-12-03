import { BrowserRouter, Route, Routes } from "react-router";
import MainLayout from "../components/layouts/MainLayout";
import { APP_ROUTES } from "../constants/appRoutes";
import Home from "../pages/Home";
import NotFound from "../pages/NotFound";
import Profile from "../pages/Profile";
import Login from "../pages/auth/Login";
import Signup from "../pages/auth/Signup";
import ProtectedRoute from "./ProtectedRoute";
import PublicRoute from "./PublicRoute";

export default function AppRoutes() {
  return (
    <BrowserRouter>
      <Routes>
        {/* Login and sign-up: signed-in users are sent on. */}
        <Route element={<PublicRoute />}>
          <Route path={APP_ROUTES.PUBLIC.LOGIN} element={<Login />} />
          <Route path={APP_ROUTES.PUBLIC.SIGNUP} element={<Signup />} />
        </Route>

        <Route element={<MainLayout />}>
          <Route path={APP_ROUTES.PUBLIC.HOME} element={<Home />} />
          {/* Needs an account. */}
          <Route element={<ProtectedRoute />}>
            <Route path={APP_ROUTES.USER.PROFILE} element={<Profile />} />
          </Route>
        </Route>

        <Route path="*" element={<NotFound />} />
      </Routes>
    </BrowserRouter>
  );
}
