import path from 'path';
import multer from 'multer';
import { AppError } from '../utils/errors';

/** In-memory upload (max 5 MB) restricted to .csv / .txt recipient lists. */
export const recipientUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext === '.csv' || ext === '.txt') return cb(null, true);
    cb(new AppError(400, 'Only .csv or .txt files are allowed'));
  },
}).single('file');
