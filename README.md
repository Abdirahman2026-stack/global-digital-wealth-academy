# Global Digital Wealth Academy (GDWA)

GDWA is a React and Vite web application connected to Supabase.

## Local development

1. Install Node.js (18 or later).
2. Install dependencies with `npm install`.
3. Copy `.env.example` to `.env.local` and set the Supabase project URL and publishable key.
4. Start the development server with `npm run dev`.
5. Create a production build with `npm run build`.

## Environment variables

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`

Never commit private service-role keys, database passwords, access tokens, or other secrets.

## Supabase migration

The migration in `supabase/migrations/20261201_certificate_verification.sql` adds the certificate verification and administrator status-control functions used by the application. Apply it only after reviewing it against the current Supabase schema and backup policy.

## Deployment

The repository is intended to use the `development` branch for preview work. Keep the `main` branch reserved for approved production releases.
