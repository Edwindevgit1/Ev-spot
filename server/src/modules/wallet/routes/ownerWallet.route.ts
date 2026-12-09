import { Router } from "express";
import { authMiddleware, walletController } from "../../../shared/config/dependencies.js";

const router = Router();

// A station owner's own wallet: the money earned from bookings.
router.use(authMiddleware.authenticate, authMiddleware.authorize("owner"));

router.get("/", walletController.getOwner);

export default router;
