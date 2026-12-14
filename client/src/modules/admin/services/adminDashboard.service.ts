import { API_ROUTES } from "../../../constants/apiRoutes";
import type { ApiEnvelope } from "../../../types/auth.types";
import api from "../../../services/api";
import type { AdminDashboard } from "../types/dashboard.types";

/** Every figure on the admin dashboard, in one read. Admin only. */
export const getAdminDashboard = async (signal?: AbortSignal): Promise<AdminDashboard> => (await api.get<ApiEnvelope<AdminDashboard>>(API_ROUTES.ADMIN.DASHBOARD, { signal })).data.data!;
