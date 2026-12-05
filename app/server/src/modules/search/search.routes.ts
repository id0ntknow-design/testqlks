import { Router } from 'express';
import { validateQuery } from '../../middlewares/validate.js';
import type { SearchHotelsQuery } from './search.schema.js';
import { searchHotelsQuerySchema } from './search.schema.js';
import { searchHotels } from './search.service.js';

export const searchRouter = Router();

searchRouter.get(
  '/hotels/search',
  validateQuery(searchHotelsQuerySchema),
  async (req, res) => {
    const query = req.query as unknown as SearchHotelsQuery;
    const result = await searchHotels(query);
    res.status(200).json(result);
  },
);
