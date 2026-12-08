import { Router } from 'express';
import * as authController from '../controllers/auth.controller.js';
import { authenticate } from '../middleware/auth.js';
import {
  staffAuthLimiter,
  tokenRefreshLimiter,
} from '../config/rateLimit.js';

const router = Router();

router.post('/login', staffAuthLimiter, authController.login);
router.post('/student-login', staffAuthLimiter, authController.studentLogin);
router.post('/refresh', tokenRefreshLimiter, authController.refresh);
router.post('/logout', authController.logout);
router.get('/me', authenticate, authController.me);
router.post('/change-password', authenticate, authController.changePassword);

export default router;
