import multer from 'multer';
import path from 'node:path';
import { AppError } from './errorHandler.js';

const ALLOWED_EXTENSIONS = new Set(['.xlsx', '.xls', '.csv', '.pdf']);

export const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10 MB
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      return cb(
        new AppError(
          400,
          'INVALID_FILE_TYPE',
          'Only .xlsx, .xls, .csv, and .pdf files are allowed.'
        )
      );
    }
    cb(null, true);
  },
});
