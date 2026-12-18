import { Router } from 'express';
import { pool } from '../db/client.js';
import { wrap } from '../lib/wrap.js';
import { requireUser, requireRole } from '../lib/auth.js';

export const usersRouter = Router();

// Användarlistan till redaktionens admin-sida.
// v.46 (A01): listan var öppen för alla, med allas e-post och roller. Nu bara för redaktörer.
usersRouter.get(
  '/',
  requireUser,
  requireRole('editor'),
  wrap(async (req, res) => {
    const result = await pool.query('select id, email, display_name, role from users order by id');
    res.json(result.rows);
  }),
);
