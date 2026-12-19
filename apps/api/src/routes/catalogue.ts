import { Router } from 'express';
import { uniportCatalogue } from '@scholars/shared';

/** Public, read-only reference catalogue; no account data is returned here. */
export function catalogueRouter() {
  const router = Router();

  router.get('/universities/uniport', (_req, res) => {
    res.json(uniportCatalogue);
  });

  return router;
}
