import { Request, Response } from 'express';
import { reconcile } from '../services/reconcileService';
import { reindexAll } from '../services/searchService';
import { AppError } from '../utils/errors';

export async function runReconcile(_req: Request, res: Response): Promise<void> {
  res.json(await reconcile());
}

export async function runReindex(_req: Request, res: Response): Promise<void> {
  try {
    res.json({ indexed: await reindexAll() });
  } catch {
    throw new AppError(503, 'Elasticsearch is not reachable');
  }
}
