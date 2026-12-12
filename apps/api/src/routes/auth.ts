import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { requireAuth, signToken, type AuthedRequest } from '../middleware/auth.js';

export const authRouter = Router();

const signupSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(8).max(128),
  name: z.string().min(1).max(120),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

authRouter.post('/signup', async (req, res) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid signup data', details: parsed.error.flatten() });
    return;
  }

  const email = parsed.data.email.toLowerCase().trim();
  const name = parsed.data.name.trim();
  const passwordHash = await bcrypt.hash(parsed.data.password, 10);

  try {
    const { rows } = await pool.query<{
      id: string;
      email: string;
      name: string;
      created_at: string;
    }>(
      `INSERT INTO users (email, password_hash, name)
       VALUES ($1, $2, $3)
       RETURNING id, email, name, created_at`,
      [email, passwordHash, name]
    );

    const user = rows[0];
    const token = signToken({ userId: user.id, email: user.email });
    res.status(201).json({ user, token });
  } catch (err: unknown) {
    const pgErr = err as { code?: string };
    if (pgErr?.code === '23505') {
      res.status(409).json({ error: 'An account with this email already exists' });
      return;
    }
    console.error('Signup error:', err);
    res.status(500).json({ error: 'Failed to create account' });
  }
});

authRouter.post('/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid login credentials' });
    return;
  }

  const email = parsed.data.email.toLowerCase().trim();
  const { rows } = await pool.query<{
    id: string;
    email: string;
    name: string;
    password_hash: string;
    created_at: string;
  }>(
    `SELECT id, email, name, password_hash, created_at
     FROM users
     WHERE email = $1`,
    [email]
  );

  const user = rows[0];
  if (!user) {
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }

  const valid = await bcrypt.compare(parsed.data.password, user.password_hash);
  if (!valid) {
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }

  const token = signToken({ userId: user.id, email: user.email });
  res.json({
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      created_at: user.created_at,
    },
    token,
  });
});

authRouter.get('/me', requireAuth, async (req: AuthedRequest, res) => {
  const { rows } = await pool.query<{
    id: string;
    email: string;
    name: string;
    created_at: string;
  }>(
    `SELECT id, email, name, created_at
     FROM users
     WHERE id = $1`,
    [req.userId]
  );

  if (!rows[0]) {
    res.status(404).json({ error: 'User not found' });
    return;
  }
  res.json({ user: rows[0] });
});
