import type { IAdminDashboardDTO } from "../../dtos/adminDashboard.dto.js";

export interface IAdminDashboardService {
  /** Every figure on the admin dashboard, read now. Read only. */
  overview(now?: Date): Promise<IAdminDashboardDTO>;
}
